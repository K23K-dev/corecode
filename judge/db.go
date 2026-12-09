package main

import (
	"context"
	"encoding/json"
	"errors"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"google.golang.org/protobuf/encoding/protojson"
)

type jobStore struct{ pool *pgxpool.Pool }

var (
	errProblemMissing = errors.New("This problem is no longer available. Refresh the page.")
	errJobNotFound    = errors.New("Job not found.")
	errJobOwnership   = errors.New("job lease is no longer owned")
)

type storedJob struct {
	id, state string
	result    *RunResult
	failure   *string
}

type claimedJob struct {
	id, problemID, code, state, owner string
	attempts                          int
}

func scanJob(row pgx.Row) (*storedJob, error) {
	job := &storedJob{}
	var result []byte
	err := row.Scan(&job.id, &job.state, &result, &job.failure)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, errJobNotFound
	}
	if err != nil {
		return nil, err
	}
	if result != nil {
		job.result = &RunResult{}
		if err := protojson.Unmarshal(result, job.result); err != nil {
			return nil, err
		}
	}
	return job, nil
}

func (s *jobStore) grading(ctx context.Context, problemID string) ([]byte, error) {
	var grading []byte
	err := s.pool.QueryRow(ctx, `SELECT grading FROM problems WHERE id = $1`, problemID).Scan(&grading)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, errProblemMissing
	}
	return grading, err
}

func (s *jobStore) find(ctx context.Context, id string) (*storedJob, error) {
	return scanJob(s.pool.QueryRow(ctx, `SELECT id, state, result, error FROM jobs WHERE id = $1`, id))
}

func (s *jobStore) submit(ctx context.Context, id, problemID, code string) (*storedJob, error) {
	_, err := s.pool.Exec(ctx, `
		INSERT INTO jobs (id, problem_id, code)
		SELECT $1, id, $3 FROM problems WHERE id = $2 AND active
		ON CONFLICT (id) DO NOTHING`, id, problemID, code)
	if err != nil {
		return nil, err
	}
	job, err := s.find(ctx, id)
	if errors.Is(err, errJobNotFound) {
		return nil, errProblemMissing
	}
	return job, err
}

func (s *jobStore) claim(ctx context.Context) (*claimedJob, error) {
	job := &claimedJob{}
	err := s.pool.QueryRow(ctx, `
		UPDATE jobs
		SET state = CASE WHEN state = 'queued' THEN 'running' ELSE state END,
		    owner_token = gen_random_uuid(),
		    lease_until = now() + interval '60 seconds',
		    attempts = attempts + 1
		WHERE id = (
			SELECT id FROM jobs
			WHERE state = 'queued' OR (state IN ('running', 'canceling') AND lease_until < now())
			ORDER BY created_at
			LIMIT 1
			FOR UPDATE SKIP LOCKED)
		RETURNING id, problem_id, code, state, owner_token, attempts`).
		Scan(&job.id, &job.problemID, &job.code, &job.state, &job.owner, &job.attempts)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return job, nil
}

func (s *jobStore) finish(ctx context.Context, job *claimedJob, state string, result *RunResult, total int, failure string) error {
	return pgx.BeginFunc(ctx, s.pool, func(tx pgx.Tx) error {
		var current string
		err := tx.QueryRow(ctx, `SELECT state FROM jobs WHERE id = $1 AND owner_token = $2 FOR UPDATE`,
			job.id, job.owner).Scan(&current)
		if errors.Is(err, pgx.ErrNoRows) {
			return errJobOwnership
		}
		if err != nil {
			return err
		}
		if current == "canceling" {
			state, result, failure = "canceled", nil, ""
		}
		var encoded []byte
		if result != nil {
			if encoded, err = protojson.Marshal(result); err != nil {
				return err
			}
		}
		if _, err := tx.Exec(ctx, `
			UPDATE jobs SET state = $2, result = $3, error = NULLIF($4, ''), owner_token = NULL, lease_until = NULL
			WHERE id = $1`, job.id, state, encoded, failure); err != nil {
			return err
		}
		if state != "completed" {
			return nil
		}
		if _, err := tx.Exec(ctx, `INSERT INTO submissions (id, problem_id, attempt) VALUES ($1, $2, $3)`,
			"judge:"+job.id, job.problemID, attempt(job, result, total)); err != nil {
			return err
		}
		_, err = tx.Exec(ctx, `UPDATE profile SET revision = revision + 1`)
		return err
	})
}

func attempt(job *claimedJob, result *RunResult, total int) []byte {
	passed, errored := 0, result.GetError() != ""
	for _, test := range result.Cases {
		if test.GetPassed() {
			passed++
		}
		errored = errored || test.GetError() != ""
	}
	status := "failed"
	if errored {
		status = "error"
	} else if passed == total {
		status = "accepted"
	}
	data, _ := json.Marshal(map[string]any{
		"id": "judge:" + job.id, "at": time.Now().UTC().Format("2006-01-02T15:04:05.000Z"),
		"code": job.code, "passed": passed, "total": total, "status": status,
	})
	return data
}

func (s *jobStore) cancel(ctx context.Context, id string) (*storedJob, error) {
	return scanJob(s.pool.QueryRow(ctx, `
		UPDATE jobs
		SET state = CASE state WHEN 'queued' THEN 'canceled' WHEN 'running' THEN 'canceling' ELSE state END
		WHERE id = $1
		RETURNING id, state, result, error`, id))
}

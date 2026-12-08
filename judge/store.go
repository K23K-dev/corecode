package main

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"

	judgev1 "github.com/K23K-dev/corecode/judge/gen"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"google.golang.org/protobuf/encoding/protojson"
)

type jobStore struct{ pool *pgxpool.Pool }

var (
	errProblemChanged   = errors.New("This problem changed. Refresh the page.")
	errSubmissionReused = errors.New("That submission ID was already used for different input.")
	errJobNotFound      = errors.New("Job not found.")
	errJobOwnership     = errors.New("job lease is no longer owned")
)

type submission struct{ id, problemID, version, code string }

func (s submission) fingerprint() string {
	data, _ := json.Marshal(struct{ ProblemID, ProblemVersion, Code string }{s.problemID, s.version, s.code})
	digest := sha256.Sum256(data)
	return hex.EncodeToString(digest[:])
}

type storedJob struct {
	id, state, fingerprint string
	result                 *judgev1.RunResult
	failure                *string
}

type claimedJob struct {
	id, problemID, problemVersion, code string
	ownerToken, containerName           string
	cancelRequested, exhausted          bool
}

const jobColumns = `id::text, state, result, error, request_fingerprint`

func scanJob(row pgx.Row) (*storedJob, error) {
	job := &storedJob{}
	var result []byte
	if err := row.Scan(&job.id, &job.state, &result, &job.failure, &job.fingerprint); err != nil {
		return nil, err
	}
	if len(result) != 0 {
		job.result = &judgev1.RunResult{}
		if err := protojson.Unmarshal(result, job.result); err != nil {
			return nil, err
		}
	}
	return job, nil
}

func (s *jobStore) gradingSpec(ctx context.Context, problemID, version string) ([]byte, error) {
	var spec []byte
	err := s.pool.QueryRow(ctx, `SELECT content FROM grading_specs WHERE problem_id = $1 AND problem_version = $2`,
		problemID, version).Scan(&spec)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, errProblemChanged
	}
	return spec, err
}

func (s *jobStore) find(ctx context.Context, id string) (*storedJob, error) {
	job, err := scanJob(s.pool.QueryRow(ctx, `SELECT `+jobColumns+` FROM jobs WHERE id = $1`, id))
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, errJobNotFound
	}
	return job, err
}

func (s *jobStore) accept(ctx context.Context, request submission) (*storedJob, error) {
	fingerprint := request.fingerprint()
	job, err := scanJob(s.pool.QueryRow(ctx, `
		INSERT INTO jobs (id, problem_id, problem_version, code, request_fingerprint)
		SELECT $1::uuid, p.id, p.current_version, $4::text, $5::text
		FROM problems p
		JOIN grading_specs s ON s.problem_id = p.id AND s.problem_version = p.current_version
		WHERE p.id = $2 AND p.active AND p.current_version = $3
		ON CONFLICT (id) DO NOTHING
		RETURNING `+jobColumns, request.id, request.problemID, request.version, request.code, fingerprint))
	if !errors.Is(err, pgx.ErrNoRows) {
		return job, err
	}
	existing, err := s.find(ctx, request.id)
	switch {
	case errors.Is(err, errJobNotFound):
		return nil, errProblemChanged
	case err != nil:
		return nil, err
	case existing.fingerprint != fingerprint:
		return nil, errSubmissionReused
	}
	return existing, nil
}

func (s *jobStore) claim(ctx context.Context) (*claimedJob, error) {
	job := &claimedJob{}
	err := s.pool.QueryRow(ctx, `
		WITH next AS MATERIALIZED (
			SELECT id, state <> 'queued' AND attempts >= 2 AS exhausted
			FROM jobs
			WHERE state = 'queued'
			   OR (state IN ('running', 'canceling') AND lease_until <= clock_timestamp())
			ORDER BY created_at, id
			LIMIT 1
			FOR UPDATE SKIP LOCKED
		), owner AS (SELECT gen_random_uuid() AS token)
		UPDATE jobs j
		SET state          = CASE WHEN j.cancel_requested THEN 'canceling' ELSE 'running' END,
		    owner_token    = owner.token,
		    lease_until    = clock_timestamp() + interval '60 seconds',
		    container_name = 'cp-job-' || owner.token,
		    attempts       = LEAST(j.attempts + 1, 2),
		    started_at     = COALESCE(j.started_at, clock_timestamp())
		FROM next, owner
		WHERE j.id = next.id
		RETURNING j.id::text, j.problem_id, j.problem_version, j.code, j.owner_token::text,
		          j.container_name, j.cancel_requested, next.exhausted`).
		Scan(&job.id, &job.problemID, &job.problemVersion, &job.code, &job.ownerToken,
			&job.containerName, &job.cancelRequested, &job.exhausted)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return job, nil
}

func (s *jobStore) finish(ctx context.Context, job *claimedJob, result *judgev1.RunResult, failure string, retry bool) error {
	var encoded []byte
	if result != nil {
		var err error
		if encoded, err = protojson.Marshal(result); err != nil {
			return err
		}
	}
	var id string
	err := s.pool.QueryRow(ctx, `SELECT id::text FROM finish_execution($1::uuid, $2::uuid, $3::jsonb, $4::text, $5::boolean)`,
		job.id, job.ownerToken, encoded, failure, retry).Scan(&id)
	if errors.Is(err, pgx.ErrNoRows) {
		return errJobOwnership
	}
	return err
}

func (s *jobStore) cancel(ctx context.Context, id string) (*storedJob, error) {
	job, err := scanJob(s.pool.QueryRow(ctx, `
		UPDATE jobs
		SET state            = CASE state WHEN 'queued' THEN 'canceled' WHEN 'running' THEN 'canceling' ELSE state END,
		    cancel_requested = cancel_requested OR state IN ('queued', 'running', 'canceling'),
		    finished_at      = CASE WHEN state = 'queued' THEN clock_timestamp() ELSE finished_at END
		WHERE id = $1
		RETURNING `+jobColumns, id))
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, errJobNotFound
	}
	return job, err
}

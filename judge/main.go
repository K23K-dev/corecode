package main

import (
	"context"
	"crypto/subtle"
	"errors"
	"log"
	"net"
	"net/http"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"

	"connectrpc.com/connect"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/moby/moby/client"
)

const judgeAddress = "127.0.0.1:8080"

func main() {
	ctx, cancel := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer cancel()
	if err := serve(ctx); err != nil {
		log.Fatal(err)
	}
}

func serve(ctx context.Context) error {
	token := os.Getenv("JUDGE_TOKEN")
	if len(token) < 32 {
		return errors.New("JUDGE_TOKEN must be at least 32 characters.")
	}
	database, err := databaseConfig(os.Getenv("POSTGRES_URL"))
	if err != nil {
		return err
	}
	listener, err := net.Listen("tcp", judgeAddress)
	if err != nil {
		return errors.New("Cannot listen on " + judgeAddress + "; check whether another judge is running.")
	}
	pool, err := pgxpool.NewWithConfig(ctx, database)
	if err != nil {
		return errors.New("Cannot configure the judge's Neon connection.")
	}
	defer pool.Close()
	docker, err := client.New(client.FromEnv)
	if err != nil {
		return errors.New("Cannot configure Docker; check DOCKER_HOST and Docker TLS settings.")
	}
	defer docker.Close()

	queue := newJobQueue(&jobStore{pool: pool}, &sandbox{docker: docker})
	go queue.start()
	protocols := new(http.Protocols)
	protocols.SetUnencryptedHTTP2(true)
	server := &http.Server{
		Handler:           newHandler(token, queue),
		Protocols:         protocols,
		ReadHeaderTimeout: 5 * time.Second,
		IdleTimeout:       75 * time.Second,
	}
	go server.Serve(listener)
	log.Printf("Judge listening on %s.", judgeAddress)

	<-ctx.Done()
	queue.drain(5 * time.Second)
	shutdown, cancel := context.WithTimeout(context.Background(), time.Second)
	defer cancel()
	server.Shutdown(shutdown)
	return nil
}

func newHandler(token string, judge JudgeServiceHandler) http.Handler {
	_, handler := NewJudgeServiceHandler(judge, connect.WithReadMaxBytes(1<<20))
	expected := []byte("Bearer " + token)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if subtle.ConstantTimeCompare([]byte(r.Header.Get("Authorization")), expected) != 1 {
			http.Error(w, "Judge authentication is required.", http.StatusUnauthorized)
			return
		}
		handler.ServeHTTP(w, r)
	})
}

func (q *jobQueue) Run(ctx context.Context, request *RunRequest) (*RunResult, error) {
	if err := q.acquire(); err != nil {
		return nil, rpcError(err)
	}
	defer q.notify()
	defer q.release()
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	defer context.AfterFunc(q.ctx, cancel)()
	result, err := q.grade(ctx, request.ProblemId, request.ProblemVersion, request.Code, "example", "")
	return result, rpcError(err)
}

func (q *jobQueue) Submit(ctx context.Context, request *SubmitRequest) (*JobSnapshot, error) {
	job, err := q.store.accept(ctx, submission{request.SubmissionId, request.ProblemId, request.ProblemVersion, request.Code})
	if err == nil {
		q.notify()
	}
	return snapshot(job), rpcError(err)
}

func (q *jobQueue) GetJob(ctx context.Context, request *JobRequest) (*JobSnapshot, error) {
	job, err := q.store.find(ctx, request.JobId)
	return snapshot(job), rpcError(err)
}

func (q *jobQueue) CancelJob(ctx context.Context, request *JobRequest) (*JobSnapshot, error) {
	job, err := q.store.cancel(ctx, request.JobId)
	if err == nil {
		q.mu.Lock()
		if stop := q.active[request.JobId]; stop != nil {
			stop()
		}
		q.mu.Unlock()
	}
	return snapshot(job), rpcError(err)
}

var statusCodes = map[error]connect.Code{
	errJobNotFound:      connect.CodeNotFound,
	errSubmissionReused: connect.CodeAlreadyExists,
	errProblemChanged:   connect.CodeFailedPrecondition,
	errInvalidGrading:   connect.CodeFailedPrecondition,
	errSlotsBusy:        connect.CodeResourceExhausted,
}

func rpcError(err error) error {
	if err == nil {
		return nil
	}
	for known, code := range statusCodes {
		if errors.Is(err, known) {
			return connect.NewError(code, known)
		}
	}
	return connect.NewError(connect.CodeUnavailable, errors.New("The judge is temporarily unavailable."))
}

func snapshot(job *storedJob) *JobSnapshot {
	if job == nil {
		return nil
	}
	state := JobState(JobState_value["JOB_STATE_"+strings.ToUpper(job.state)])
	return &JobSnapshot{JobId: job.id, State: state, Result: job.result, Error: job.failure}
}

func databaseConfig(value string) (*pgxpool.Config, error) {
	value = strings.TrimSpace(value)
	if value == "" {
		return nil, errors.New("POSTGRES_URL is required. Add your Neon connection string to judge.env.")
	}
	database, err := pgxpool.ParseConfig(value)
	if err != nil {
		// Parser errors may include the password, so they are never shown.
		return nil, errors.New("POSTGRES_URL must be a PostgreSQL connection string.")
	}
	connection := database.ConnConfig
	database.MaxConns, database.MinConns, database.MinIdleConns = 4, 0, 0
	database.MaxConnIdleTime = 10 * time.Second
	connection.ConnectTimeout = 5 * time.Second
	connection.RuntimeParams["statement_timeout"] = "15000"
	connection.RuntimeParams["application_name"] = "code-practice-judge"
	return database, nil
}

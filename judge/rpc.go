package main

import (
	"context"
	"crypto/subtle"
	"errors"
	"net/http"
	"regexp"
	"strings"

	"connectrpc.com/connect"
	judgev1 "github.com/K23K-dev/corecode/judge/gen"
	"github.com/K23K-dev/corecode/judge/gen/judgev1connect"
)

func newHandler(token string, judge judgev1connect.JudgeServiceHandler) http.Handler {
	_, handler := judgev1connect.NewJudgeServiceHandler(judge, connect.WithReadMaxBytes(1<<20))
	expected := []byte("Bearer " + token)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if subtle.ConstantTimeCompare([]byte(r.Header.Get("Authorization")), expected) != 1 {
			http.Error(w, "Judge authentication is required.", http.StatusUnauthorized)
			return
		}
		handler.ServeHTTP(w, r)
	})
}

type rpcServer struct {
	queue *jobQueue
	store *jobStore
}

func (s *rpcServer) Run(ctx context.Context, request *judgev1.RunRequest) (*judgev1.RunResult, error) {
	result, err := s.queue.run(ctx, request.ProblemId, request.ProblemVersion, request.Code)
	return result, rpcError(err)
}

func (s *rpcServer) Submit(ctx context.Context, request *judgev1.SubmitRequest) (*judgev1.JobSnapshot, error) {
	if err := checkID(request.SubmissionId); err != nil {
		return nil, err
	}
	job, err := s.queue.submit(ctx, submission{request.SubmissionId, request.ProblemId, request.ProblemVersion, request.Code})
	return snapshot(job), rpcError(err)
}

func (s *rpcServer) GetJob(ctx context.Context, request *judgev1.JobRequest) (*judgev1.JobSnapshot, error) {
	if err := checkID(request.JobId); err != nil {
		return nil, err
	}
	job, err := s.store.find(ctx, request.JobId)
	return snapshot(job), rpcError(err)
}

func (s *rpcServer) CancelJob(ctx context.Context, request *judgev1.JobRequest) (*judgev1.JobSnapshot, error) {
	if err := checkID(request.JobId); err != nil {
		return nil, err
	}
	job, err := s.queue.cancel(ctx, request.JobId)
	return snapshot(job), rpcError(err)
}

var uuidPattern = regexp.MustCompile(`^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`)

func checkID(id string) error {
	if !uuidPattern.MatchString(id) {
		return connect.NewError(connect.CodeInvalidArgument, errors.New("Provide a lowercase UUID."))
	}
	return nil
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

func snapshot(job *storedJob) *judgev1.JobSnapshot {
	if job == nil {
		return nil
	}
	state := judgev1.JobState(judgev1.JobState_value["JOB_STATE_"+strings.ToUpper(job.state)])
	return &judgev1.JobSnapshot{JobId: job.id, State: state, Result: job.result, Error: job.failure}
}

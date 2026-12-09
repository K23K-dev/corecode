package main

import (
	"context"
	"encoding/json"
	"errors"
	"log"
	"sync"
	"time"

	"google.golang.org/protobuf/encoding/protojson"
)

const (
	slotCount     = 2
	leaseDuration = 60 * time.Second
)

var (
	errSlotsBusy      = errors.New("Both execution slots are busy. Try again shortly.")
	errNotReady       = errors.New("The judge is not ready yet.")
	errInvalidGrading = errors.New("This problem's grading is broken.")
)

type jobQueue struct {
	store      *jobStore
	sandbox    *sandbox
	ctx        context.Context
	cancelWork context.CancelFunc
	wake       chan struct{}
	running    sync.WaitGroup

	mu       sync.Mutex
	ready    bool
	draining bool
	slots    int
	active   map[string]context.CancelFunc
}

func newJobQueue(store *jobStore, sandbox *sandbox) *jobQueue {
	ctx, cancel := context.WithCancel(context.Background())
	return &jobQueue{
		store: store, sandbox: sandbox, ctx: ctx, cancelWork: cancel,
		wake: make(chan struct{}, 1), active: make(map[string]context.CancelFunc),
	}
}

func (q *jobQueue) start() {
	if !q.sandbox.prepare(q.ctx) {
		return
	}
	q.mu.Lock()
	q.ready = true
	q.mu.Unlock()
	time.AfterFunc(leaseDuration+time.Second, q.notify)
	for {
		for q.claimOne() {
		}
		select {
		case <-q.ctx.Done():
			return
		case <-q.wake:
		}
	}
}

func (q *jobQueue) claimOne() bool {
	if q.acquire() != nil {
		return false
	}
	ctx, cancel := context.WithTimeout(q.ctx, 5*time.Second)
	job, err := q.store.claim(ctx)
	cancel()
	if err != nil || job == nil {
		q.release()
		if err != nil && q.ctx.Err() == nil {
			time.AfterFunc(5*time.Second, q.notify)
		}
		return false
	}
	ctx, cancel = context.WithCancel(q.ctx)
	q.mu.Lock()
	q.active[job.id] = cancel
	q.mu.Unlock()
	go func() {
		q.work(ctx, job)
		cancel()
		q.mu.Lock()
		delete(q.active, job.id)
		q.mu.Unlock()
		q.release()
		q.notify()
	}()
	return true
}

func (q *jobQueue) work(ctx context.Context, job *claimedJob) {
	state, failure, total := "failed", "", 0
	var result *RunResult
	switch {
	case job.state == "canceling":
		state = "canceled"
	case job.attempts > 2:
		failure = "Execution was interrupted twice. Submit again to retry."
	default:
		var err error
		result, total, err = q.grade(ctx, job.problemID, job.code, "submit")
		switch {
		case err == nil:
			state = "completed"
		case errors.Is(err, errInvalidGrading):
			failure = err.Error()
		case job.attempts < 2:
			state = "queued"
		default:
			failure = "The execution runtime was interrupted."
		}
	}
	// Save even after a cancel: the SQL rejects a stale owner, and a saved Stop beats the result.
	saveCtx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	if err := q.store.finish(saveCtx, job, state, result, total, failure); err != nil && !errors.Is(err, errJobOwnership) {
		log.Print("Could not save a job's result; it retries when its lease expires.")
		time.AfterFunc(leaseDuration, q.notify)
	}
}

func (q *jobQueue) grade(ctx context.Context, problemID, code, mode string) (*RunResult, int, error) {
	spec, err := q.store.grading(ctx, problemID)
	if err != nil {
		return nil, 0, err
	}
	var parsed struct {
		Runtime string            `json:"runtime"`
		Cases   []json.RawMessage `json:"cases"`
	}
	if json.Unmarshal(spec, &parsed) != nil || graderImages[parsed.Runtime] == "" {
		return nil, 0, errInvalidGrading
	}
	payload, _ := json.Marshal(map[string]any{
		"problemId": problemID, "spec": json.RawMessage(spec), "code": code, "mode": mode,
	})
	total := len(parsed.Cases)
	started := time.Now()
	output, err := q.sandbox.run(ctx, graderImages[parsed.Runtime], payload)
	if limit, ok := errors.AsType[limitError](err); ok {
		message := limit.Error()
		return &RunResult{Error: &message, DurationMs: float64(time.Since(started).Milliseconds())}, total, nil
	}
	if err != nil {
		return nil, 0, err
	}
	cases := total
	if mode == "example" {
		cases = 1
	}
	result := &RunResult{}
	if (protojson.UnmarshalOptions{DiscardUnknown: true}).Unmarshal(output, result) != nil ||
		(result.GetError() == "" && len(result.Cases) != cases) {
		return nil, 0, errInvalidGrading
	}
	return result, total, nil
}

func (q *jobQueue) acquire() error {
	q.mu.Lock()
	defer q.mu.Unlock()
	switch {
	case !q.ready || q.draining:
		return errNotReady
	case q.slots >= slotCount:
		return errSlotsBusy
	}
	q.slots++
	q.running.Add(1)
	return nil
}

func (q *jobQueue) release() {
	q.mu.Lock()
	q.slots--
	q.mu.Unlock()
	q.running.Done()
}

func (q *jobQueue) notify() {
	select {
	case q.wake <- struct{}{}:
	default:
	}
}

func (q *jobQueue) drain(grace time.Duration) {
	q.mu.Lock()
	q.draining = true
	q.mu.Unlock()
	finished := make(chan struct{})
	go func() {
		q.running.Wait()
		close(finished)
	}()
	select {
	case <-finished:
	case <-time.After(grace):
	}
	q.cancelWork()
	<-finished
}

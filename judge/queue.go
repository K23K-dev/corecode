package main

import (
	"context"
	"errors"
	"log"
	"sync"
	"time"

	judgev1 "github.com/K23K-dev/corecode/judge/gen"
)

const (
	slotCount     = 2
	leaseDuration = 60 * time.Second
)

var (
	errSlotsBusy          = errors.New("Both execution slots are busy. Try again shortly.")
	errRuntimeUnavailable = errors.New("The execution runtime is unavailable.")
	errShuttingDown       = errors.New("The judge is shutting down.")
)

type jobQueue struct {
	store      *jobStore
	executor   *executor
	ctx        context.Context
	cancelWork context.CancelFunc
	wake       chan struct{}
	stopped    chan struct{}
	running    sync.WaitGroup

	mu       sync.Mutex
	ready    bool
	draining bool
	slots    int
	active   map[string]context.CancelFunc
}

func newJobQueue(store *jobStore, executor *executor) *jobQueue {
	ctx, cancel := context.WithCancel(context.Background())
	return &jobQueue{
		store: store, executor: executor, ctx: ctx, cancelWork: cancel,
		wake: make(chan struct{}, 1), stopped: make(chan struct{}), active: make(map[string]context.CancelFunc),
	}
}

func (q *jobQueue) start() {
	defer close(q.stopped)
	if !q.executor.prepare(q.ctx) {
		return
	}
	q.mu.Lock()
	q.ready = true
	q.mu.Unlock()
	q.claimJobs()
}

func (q *jobQueue) claimJobs() {
	time.AfterFunc(leaseDuration+time.Second, q.notify)
	ticker := time.NewTicker(time.Hour)
	defer ticker.Stop()
	for {
		for q.claimOne() {
		}
		select {
		case <-q.ctx.Done():
			return
		case <-ticker.C:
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
	var result *judgev1.RunResult
	failure, retry := "", false
	switch {
	case job.cancelRequested:
	case job.exhausted:
		failure = "Execution was interrupted twice. Submit again to retry."
	default:
		var err error
		if result, err = q.gradeJob(ctx, job); err != nil {
			retry = !errors.Is(err, errInvalidSpec) && !errors.Is(err, errInvalidResult)
			failure = "The execution runtime was interrupted."
			if !retry {
				failure = "The grading specification or result was invalid."
			}
		}
	}
	// Save even after a cancel: the SQL rejects a stale owner, and a saved Stop beats the result.
	saveCtx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	if err := q.store.finish(saveCtx, job, result, failure, retry); err != nil && !errors.Is(err, errJobOwnership) {
		log.Print("Could not save a job's result; it retries when its lease expires.")
		time.AfterFunc(leaseDuration, q.notify)
	}
}

func (q *jobQueue) gradeJob(ctx context.Context, job *claimedJob) (*judgev1.RunResult, error) {
	spec, err := q.store.gradingSpec(ctx, job.problemID, job.problemVersion)
	if err != nil {
		return nil, err
	}
	input, err := newExecution(job.problemID, job.problemVersion, job.code, "submit", spec)
	if err != nil {
		return nil, err
	}
	input.container = job.containerName
	return grade(ctx, q.executor, input)
}

func (q *jobQueue) run(ctx context.Context, problemID, version, code string) (*judgev1.RunResult, error) {
	spec, err := q.store.gradingSpec(ctx, problemID, version)
	if err != nil {
		return nil, err
	}
	input, err := newExecution(problemID, version, code, "example", spec)
	if err != nil {
		return nil, err
	}
	if err := q.acquire(); err != nil {
		return nil, err
	}
	defer q.notify()
	defer q.release()
	runCtx, cancel := context.WithCancel(ctx)
	defer cancel()
	stop := context.AfterFunc(q.ctx, cancel)
	defer stop()
	result, err := grade(runCtx, q.executor, input)
	if err != nil && ctx.Err() == nil && q.ctx.Err() != nil {
		return nil, errShuttingDown
	}
	return result, err
}

func (q *jobQueue) submit(ctx context.Context, request submission) (*storedJob, error) {
	job, err := q.store.accept(ctx, request)
	if err == nil {
		q.notify()
	}
	return job, err
}

func (q *jobQueue) cancel(ctx context.Context, id string) (*storedJob, error) {
	job, err := q.store.cancel(ctx, id)
	if err != nil {
		return nil, err
	}
	q.mu.Lock()
	if stop := q.active[id]; stop != nil {
		stop()
	}
	q.mu.Unlock()
	return job, nil
}

func (q *jobQueue) acquire() error {
	q.mu.Lock()
	defer q.mu.Unlock()
	switch {
	case !q.ready || q.draining:
		return errRuntimeUnavailable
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
	<-q.stopped
}

# Code Practice

A Next.js coding-practice website with a TypeScript frontend and API, plus a Go judge.
Problems, grading cases, and submissions live in Neon; drafts and stars stay in the browser.

## How it works

- **Practice platform.** Problems come in decks for Python (with NumPy, pandas, and PyTorch
  helpers), frontend, and Express backend work. Run grades the first example; Submit grades
  every case. Drafts and stars save in the browser (`src/lib/progress-store.ts`), and only an
  accepted submission marks a problem solved. The graders live in `judge/sandbox/`: `grade.py` for
  Python, and `grade.mjs` for frontend code in headless Chromium and backends against an
  in-memory Postgres.
- **Execution service.** The website calls the Go judge over gRPC (`judge/judge.proto`,
  `judge/main.go`). Every grading runs in a fresh Docker container with no network, a read-only
  filesystem, no capabilities, 1 GiB of memory, 2 CPUs, and 256 processes. After 20 seconds
  the judge kills and removes it (`judge/sandbox.go`). Stop cancels a queued or running
  submission, and a Run stops when its request is canceled (`judge/main.go`).
- **Durable queue.** Submit stores the job in Postgres before answering, keyed by a UUID the
  browser reuses on every retry (`src/lib/useRunner.ts`). `INSERT … ON CONFLICT DO NOTHING`
  makes those retries idempotent (`judge/db.go`). Two execution slots claim jobs with
  `FOR UPDATE SKIP LOCKED` under a 60-second lease and an owner token. If a judge dies, its
  job is claimed again once the lease expires, and the old owner's result is rejected. A
  finished job and its saved submission are written in one transaction. A job interrupted
  twice fails instead of looping, and leftover containers are removed at startup.

## Project layout

- `src/app/`: Next.js pages: `page.tsx` is the problem list (`/`), and
  `problems/[id]/page.tsx` is a problem. `api/[...path]/route.ts` hands every `/api` request to
  `server/router.ts`.
- `src/components/`: React components, built from Mantine components.
- `src/lib/`: browser code: `api.ts` (fetch), `progress-store.ts` (drafts and stars in the
  browser, plus solved problems from the server), `useRunner.ts` (Run, Submit, and Stop), and
  `theme.ts` (the Mantine theme).
- `src/shared.ts`: the types both sides use.
- `src/server/`: the backend.
  - `router.ts`: every endpoint (a Hono router), with its request checks, Zod schemas, and
    error responses.
  - `db.ts`: the database pool and all the SQL.
  - `judge.ts`: the Go judge's gRPC client. `judge_pb.ts` is generated from `judge.proto`.
- `judge/`: the Go gRPC judge.
  - `main.go`: starts the judge and answers its four gRPC calls (Run, Submit, GetJob,
    CancelJob).
  - `queue.go`: the two execution slots, the claim loop for queued submissions, and grading.
  - `db.go`: all the SQL.
  - `sandbox.go`: runs each grading in a fresh, locked-down Docker container.
  - `judge.proto`: the gRPC contract. `npm run judge:generate` rebuilds `judge.pb.go`,
    `judge.connect.go`, and `src/server/judge_pb.ts` from it, as set in `buf.gen.yaml`.
  - `sandbox/`: the two grader images (`python.Dockerfile` with `grade.py`,
    `javascript.Dockerfile` with `grade.mjs`).
  - `deploy/`: the VM's systemd unit and Caddyfile.

Names: a *problem* is one coding question; the *catalog* is every deck and problem;
*progress* is your solved problems and past submissions (only an accepted submission marks a
problem solved); a *run* checks the first example; a *submission* is graded on every case and
saved.

## Run locally

Requires Node.js 22.12+ and a private `.env` with `POSTGRES_URL`, `JUDGE_URL`, and
`JUDGE_TOKEN`. Use [.env.example](.env.example) as the template.

```sh
npm install
npm run dev
```

Open [localhost:5173](http://127.0.0.1:5173). For a built version, run
`npm run build` followed by `npm start`.

Both websites use the same Go judge, on its VM (see [Judge VM](#judge-vm)). Submissions
live in Neon and save history and progress together.

Run `npm run check` and `npm run judge:check` to verify changes. The judge commands need
Go 1.27+ on your PATH (on Windows, `winget install GoLang.Go`). `npm run judge:images`
rebuilds the Docker grading images, and `npm run judge:build-linux` builds the judge for the VM.

## Vercel

Use the **Next.js** framework preset with default build/output settings.
Keep **Vercel Authentication → All Deployments** enabled: the app has no sign-in of its own
and keeps one person's progress. Set these variables in Production only:

- `POSTGRES_URL`: the existing Neon connection.
- `JUDGE_URL`: the judge's HTTPS address, the same one used locally.
- `JUDGE_TOKEN`: the same private token configured on the judge.

The website calls the judge with gRPC over HTTPS. A job whose judge stops is retried once
its 60-second lease expires. Preview deployments have none of these variables, so they cannot
reach the database or the judge.

## Judge VM

The judge runs on one always-on Linux VM with Docker. Caddy, on the same VM, terminates HTTPS
and forwards gRPC to the judge, which listens only on `127.0.0.1:8080`.

1. Create an Ubuntu 24.04 x86-64 VM with at least 4 GB of RAM (two 1 GiB grading slots plus
   Chromium). Point a DNS name such as `judge.example.com` at it, and allow only ports 22, 80,
   and 443 in its firewall.
2. On the VM, install Docker and Caddy, and add a user for the judge:
   ```sh
   curl -fsSL https://get.docker.com | sudo sh
   sudo apt-get install -y caddy
   sudo useradd --system --no-create-home judge
   ```
3. From this repo, send the grader images, the judge binary, and the two deploy files:
   ```sh
   npm run judge:images && npm run judge:build-linux
   docker save cp-practice-python:3 coding-practice-js:4 | ssh you@VM sudo docker load
   scp build/judge-linux-amd64 judge/deploy/* you@VM:
   ```
4. On the VM, install them. Put your judge's DNS name in the Caddyfile, and `POSTGRES_URL` and
   `JUDGE_TOKEN` in the environment file:
   ```sh
   sudo install -m 755 judge-linux-amd64 /usr/local/bin/code-practice-judge
   sudo install -m 644 code-practice-judge.service /etc/systemd/system/
   sudo install -m 644 Caddyfile /etc/caddy/Caddyfile && sudoedit /etc/caddy/Caddyfile
   sudo mkdir -p /etc/code-practice && sudoedit /etc/code-practice/judge.env
   sudo chmod 600 /etc/code-practice/judge.env
   sudo systemctl daemon-reload && sudo systemctl enable --now code-practice-judge
   sudo systemctl reload caddy
   ```
5. `journalctl -u code-practice-judge` should show "Judge listening on 127.0.0.1:8080". Then set
   `JUDGE_URL=https://judge.example.com` in `.env` and in Vercel.

To update the judge, repeat steps 3 and 4 for what changed, then
`sudo systemctl restart code-practice-judge`. Queued submissions wait in Neon meanwhile.

The schema lives in Neon, and database changes are applied by hand; starting or deploying the
website doesn't change it. Never commit credentials.

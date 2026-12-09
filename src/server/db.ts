import { attachDatabasePool } from '@vercel/functions';
import { Pool } from 'pg';
import type { Attempt, Catalog, Problem, ProgressData } from '../shared';

let pool: Pool | undefined;

function database() {
  if (pool) return pool;
  const connectionString = process.env.POSTGRES_URL?.trim();
  if (!connectionString)
    throw new Error('POSTGRES_URL is required. Add your Neon connection string to .env.');
  pool = new Pool({
    connectionString,
    max: 4,
    connectionTimeoutMillis: 5000,
    idleTimeoutMillis: 10000,
    statement_timeout: 15000,
    application_name: 'code-practice',
  });
  pool.on('error', (error) => console.error(`Idle database connection failed: ${error.message}`));
  if (process.env.VERCEL === '1') attachDatabasePool(pool);
  return pool;
}

export async function readCatalog(): Promise<Catalog> {
  const [decks, problems] = await Promise.all([
    database().query<Catalog['decks'][number]>('SELECT id, name FROM decks ORDER BY position'),
    database().query<{ content: Problem }>('SELECT content FROM problems ORDER BY position'),
  ]);
  return { decks: decks.rows, problems: problems.rows.map((row) => row.content) };
}

export async function readProgress(): Promise<ProgressData> {
  const { rows } = await database().query<{ problem_id: string; attempt: Attempt }>(
    'SELECT problem_id, attempt FROM submissions ORDER BY received_at',
  );
  const progress: ProgressData = {};
  for (const { problem_id: id, attempt } of rows) {
    const entry = (progress[id] ??= { solved: false, attempts: [] });
    entry.solved ||= attempt.status === 'accepted';
    entry.attempts.push(attempt);
  }
  for (const entry of Object.values(progress)) entry.attempts = entry.attempts.slice(-20);
  return progress;
}

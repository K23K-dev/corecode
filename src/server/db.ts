import { attachDatabasePool } from '@vercel/functions';
import { Pool, type PoolClient } from 'pg';
import {
  applyProgressChanges,
  type Attempt,
  type Catalog,
  type Problem,
  type ProgressChanges,
  type ProgressData,
  type ProgressState,
} from '../shared';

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
    database().query<Catalog['decks'][number]>(
      'SELECT id, name FROM decks WHERE active ORDER BY position',
    ),
    database().query<{ content: Problem }>(
      'SELECT content FROM problems WHERE active ORDER BY position',
    ),
  ]);
  return { decks: decks.rows, problems: problems.rows.map((row) => row.content) };
}

type Draft = { draft: string; updatedAt: string };
type ProfileRow = { revision: string; drafts: Record<string, Draft>; stars: string[] };

export async function readState(client: Pool | PoolClient = database()): Promise<ProgressState> {
  const {
    rows: [profile],
  } = await client.query<ProfileRow>('SELECT revision, drafts, stars FROM profile');
  if (!profile) throw new Error('The practice profile is missing.');
  const { rows } = await client.query<{ problem_id: string; attempt: Attempt }>(
    'SELECT problem_id, attempt FROM submissions ORDER BY received_at',
  );
  const history: Record<string, Attempt[]> = {};
  for (const { problem_id, attempt } of rows) (history[problem_id] ??= []).push(attempt);
  const progress: ProgressData = {};
  for (const [id, { draft, updatedAt }] of Object.entries(profile.drafts))
    progress[id] = { draft, updatedAt, solved: false, attempts: [] };
  for (const [id, attempts] of Object.entries(history)) {
    const latest = attempts[attempts.length - 1];
    const saved = progress[id] ?? { draft: latest.code, updatedAt: latest.at };
    progress[id] = {
      ...saved,
      solved: attempts.some((attempt) => attempt.status === 'accepted'),
      attempts: attempts.slice(-20),
    };
  }
  return { revision: Number(profile.revision), progress, stars: profile.stars };
}

export async function writeState(changes: ProgressChanges): Promise<ProgressState> {
  const client = await database().connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT 1 FROM profile FOR UPDATE');
    const next = applyProgressChanges(await readState(client), changes);
    const drafts: Record<string, Draft> = {};
    for (const [id, { draft, updatedAt }] of Object.entries(next.progress))
      drafts[id] = { draft, updatedAt };
    const {
      rows: [{ revision }],
    } = await client.query<{ revision: string }>(
      'UPDATE profile SET revision = revision + 1, drafts = $1, stars = $2 RETURNING revision',
      [JSON.stringify(drafts), JSON.stringify(next.stars)],
    );
    await client.query('COMMIT');
    return { revision: Number(revision), ...next };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

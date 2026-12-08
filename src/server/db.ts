import { attachDatabasePool } from '@vercel/functions';
import { Pool, type PoolClient } from 'pg';
import {
  applyProgressChanges,
  type Attempt,
  type Catalog,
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

export async function readCatalog() {
  const {
    rows: [catalog],
  } = await database().query<Catalog>(`
    SELECT (SELECT COALESCE(jsonb_agg(content ORDER BY position), '[]') FROM decks WHERE active) AS decks,
           (SELECT COALESCE(jsonb_agg(v.content ORDER BY p.position), '[]')
            FROM problems p
            JOIN problem_versions v ON v.problem_id = p.id AND v.version = p.current_version
            WHERE p.active) AS problems`);
  return catalog;
}

type Draft = { draft: string; updatedAt: string };
type ProfileRow = { revision: string; drafts: Record<string, Draft>; stars: string[] };
type HistoryRow = { problem_id: string; solved: boolean; attempts: Attempt[] };

export async function readState(client: Pool | PoolClient = database()): Promise<ProgressState> {
  const {
    rows: [profile],
  } = await client.query<ProfileRow>(
    'SELECT revision::text, drafts, stars FROM profile WHERE id = 1',
  );
  if (!profile) throw new Error('The practice profile is missing.');
  const { rows: history } = await client.query<HistoryRow>(`
    SELECT problem_id,
           bool_or(attempt->>'status' = 'accepted') AS solved,
           jsonb_agg(attempt ORDER BY at, id) FILTER (WHERE recent <= 20) AS attempts
    FROM (
      SELECT problem_id, id, attempt, (attempt->>'at')::timestamptz AS at,
             row_number() OVER (PARTITION BY problem_id ORDER BY (attempt->>'at')::timestamptz DESC, id DESC) AS recent
      FROM submissions
    ) ranked
    GROUP BY problem_id`);
  const progress: ProgressData = {};
  for (const [id, { draft, updatedAt }] of Object.entries(profile.drafts))
    progress[id] = { draft, updatedAt, solved: false, attempts: [] };
  for (const { problem_id: id, solved, attempts } of history) {
    const latest = attempts[attempts.length - 1];
    const saved = progress[id] ?? { draft: latest.code, updatedAt: latest.at };
    progress[id] = { ...saved, solved, attempts };
  }
  return { revision: Number(profile.revision), progress, stars: profile.stars };
}

export async function writeState(changes: ProgressChanges): Promise<ProgressState> {
  const client = await database().connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT id FROM profile WHERE id = 1 FOR UPDATE');
    const next = applyProgressChanges(await readState(client), changes);
    const drafts: Record<string, Draft> = {};
    for (const [id, { draft, updatedAt }] of Object.entries(next.progress))
      drafts[id] = { draft, updatedAt };
    const {
      rows: [{ revision }],
    } = await client.query<{ revision: string }>(
      `UPDATE profile SET revision = revision + 1, drafts = $1, stars = $2
       WHERE id = 1 RETURNING revision::text`,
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

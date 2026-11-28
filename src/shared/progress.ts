// Saved progress: GET and PUT /api/state return a ProgressState; autosave sends ProgressChanges.

// The editor enforces these code limits, and the API checks them again.
export const MAX_CODE_BYTES = 50 * 1024;
export const MAX_CODE_CHARACTERS = 32_768;
export const MAX_PROBLEMS = 1000;

export type Attempt = {
  id: string;
  at: string;
  code: string;
  passed: number;
  total: number;
  status: 'accepted' | 'failed' | 'error';
  durationMs: number;
  problemVersion?: string | null;
};
type ProblemProgress = { draft: string; updatedAt: string; solved: boolean; attempts: Attempt[] };
export type ProgressData = {
  version: 1;
  // Each problem's saved entry. Renaming "exercises" would need a migration of stored data.
  exercises: Record<string, ProblemProgress>;
};
export type ProgressState = { revision: number; progress: ProgressData; stars: string[] };

// Unsaved edits: the latest draft and star per problem.
export type ProgressChanges = {
  drafts: Record<string, { at: string; value: string }>;
  stars: Record<string, boolean>;
};

export const noChanges = (): ProgressChanges => ({ drafts: {}, stars: {} });

/**
 * The newest draft wins, so a late save can't replace newer code; stars take the value sent.
 * Solved flags come only from the judge.
 */
export function applyProgressChanges(state: ProgressState, changes: ProgressChanges) {
  const exercises = { ...state.progress.exercises };
  for (const [id, draft] of Object.entries(changes.drafts)) {
    const previous = exercises[id];
    if (!previous || Date.parse(draft.at) > Date.parse(previous.updatedAt))
      exercises[id] = {
        ...(previous ?? { solved: false, attempts: [] }),
        draft: draft.value,
        updatedAt: draft.at,
      };
  }
  const stars = new Set(state.stars);
  for (const [id, starred] of Object.entries(changes.stars)) {
    if (starred) stars.add(id);
    else stars.delete(id);
  }
  return { progress: { version: 1 as const, exercises }, stars: [...stars].sort() };
}

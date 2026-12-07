export const MAX_CODE_BYTES = 50 * 1024;
export const MAX_CODE_CHARACTERS = 32_768;

export type Problem = {
  version: string;
  id: string;
  title: string;
  deckId: string;
  deck: string;
  language: string;
  extension: string;
  difficulty: string;
  prompt: string;
  starterCode: string;
  referenceCode: string;
  explanation?: string;
  solutionAlternatives?: {
    title: string;
    explanation: string;
    code: string;
    complexity?: string;
  }[];
  topic?: string;
  requirements?: string[];
  preview?: {
    caption: string;
    html?: string;
    css?: string;
    setup?: string;
    widths?: number[];
    assets?: Record<string, string>;
  };
  examples?: { input: string; output: string; inputLabel?: string; outputLabel?: string }[];
  entryPoint?: string;
};

export type Catalog = { decks: { id: string; name: string }[]; problems: Problem[] };

export type Attempt = {
  id: string;
  at: string;
  code: string;
  passed: number;
  total: number;
  status: 'accepted' | 'failed' | 'error';
};

type ProblemProgress = { draft: string; updatedAt: string; solved: boolean; attempts: Attempt[] };
export type ProgressData = Record<string, ProblemProgress>;
export type ProgressState = { revision: number; progress: ProgressData; stars: string[] };
export type ProgressChanges = {
  drafts: Record<string, { at: string; value: string }>;
  stars: Record<string, boolean>;
};

export function applyProgressChanges(state: ProgressState, changes: ProgressChanges) {
  const progress = { ...state.progress };
  for (const [id, draft] of Object.entries(changes.drafts)) {
    const previous = progress[id];
    if (!previous || Date.parse(draft.at) > Date.parse(previous.updatedAt))
      progress[id] = {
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
  return { progress, stars: [...stars].sort() };
}

type CaseResult = {
  name: string;
  input: string;
  expected?: string;
  actual?: string;
  passed?: boolean;
  error?: string;
};
export type RunResult = { cases: CaseResult[]; stdout: string; error?: string };
export type JobSnapshot = {
  jobId: string;
  state: 'queued' | 'running' | 'canceling' | 'completed' | 'failed' | 'canceled';
  result?: RunResult;
  error?: string;
};

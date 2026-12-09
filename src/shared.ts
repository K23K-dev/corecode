export const MAX_CODE_CHARACTERS = 32_768;

export type Problem = {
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

export type ProgressData = Record<string, { solved: boolean; attempts: Attempt[] }>;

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

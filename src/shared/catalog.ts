// What GET /api/catalog returns: every active deck, and the current version of every active problem.

export type Problem = {
  // The problem's current version. Run and Submit send it back, so the judge grades that version.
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
  // A frontend problem's target page, built from its reference solution.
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

import { z } from 'zod';
import { MAX_CODE_BYTES, MAX_CODE_CHARACTERS, MAX_PROBLEMS } from '../shared/progress';

// The API's only runtime validation: every request body and URL parameter it accepts. Responses
// aren't re-checked, because the handlers and the browser compile against the types in src/shared.

const encoder = new TextEncoder();

// Postgres text can't hold NUL, and UTF-8 can't encode lone surrogates, so text with either is refused.
const validText = z
  .string()
  .refine(
    (value) => !value.includes('\0') && !/[\uD800-\uDFFF]/u.test(value),
    'Text contains invalid Unicode.',
  );
const Identifier = validText
  .max(200)
  .refine(
    (value) =>
      value.trim().length > 0 && !['__proto__', 'prototype', 'constructor'].includes(value),
    'Invalid identifier.',
  );
const CodeText = validText.refine(
  (value) => encoder.encode(value).byteLength <= MAX_CODE_BYTES,
  'Keep code under 50 KiB.',
);
const ProblemVersion = z.string().regex(/^[a-f0-9]{64}$/);
const problemMap = <T extends z.ZodType>(value: T) =>
  z
    .record(Identifier, value)
    .refine((items) => Object.keys(items).length <= MAX_PROBLEMS, 'Too many saved problems.');

export const JobID = z
  .string()
  .regex(/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i)
  .toLowerCase();

// POST /api/run. Submit also sends the UUID it reuses on every retry.
const input = {
  problemId: Identifier,
  problemVersion: ProblemVersion,
  code: CodeText.max(MAX_CODE_CHARACTERS),
};
export const ExecutionRequest = z.discriminatedUnion('mode', [
  z.strictObject({ ...input, mode: z.literal('example') }),
  z.strictObject({ ...input, mode: z.literal('submit'), submissionId: JobID }),
]);

// PUT /api/state: an autosave batch. Not strict, because an older tab may still send `solved`;
// parsing drops it.
export const ProgressChangesSchema = z.object({
  drafts: problemMap(z.strictObject({ at: z.iso.datetime(), value: CodeText })),
  stars: problemMap(z.boolean()),
});

// POST /api/jobs/:id/cancel sends an empty object.
export const EmptyBody = z.strictObject({});

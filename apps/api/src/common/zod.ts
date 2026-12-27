import type { z, ZodError, ZodTypeAny } from 'zod';
import { AppError } from './errors';

/** Flattens Zod issues into `{ "field.path": "message" }`. */
export function zodFields(error: ZodError): Record<string, string> {
  const out: Record<string, string> = {};
  for (const issue of error.issues) {
    const key = issue.path.length ? issue.path.join('.') : '_';
    if (!out[key]) out[key] = issue.message;
  }
  return out;
}

/** Parses untrusted input or throws the standard 400 error envelope. */
export function parseWith<T extends ZodTypeAny>(
  schema: T,
  input: unknown,
  message = 'Some fields are invalid.',
): z.output<T> {
  const result = schema.safeParse(input);
  if (!result.success) {
    throw new AppError(400, 'VALIDATION_ERROR', message, { fields: zodFields(result.error) });
  }
  return result.data;
}

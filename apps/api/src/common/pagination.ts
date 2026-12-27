import { z } from 'zod';
import { AppError } from './errors';

export const listQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(20),
  cursor: z.string().min(1).max(200).optional(),
});

export type ListQuery = z.infer<typeof listQuerySchema>;

/** Cursors are opaque base64url strings to API consumers. */
export function encodeCursor(id: string): string {
  return Buffer.from(JSON.stringify({ i: id }), 'utf8').toString('base64url');
}

export function decodeCursor(cursor: string): string {
  try {
    const parsed = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as { i?: unknown };
    if (typeof parsed.i !== 'string' || parsed.i.length === 0) throw new Error('bad cursor');
    return parsed.i;
  } catch {
    throw new AppError(400, 'INVALID_CURSOR', 'The page cursor is not valid. Start from the first page.');
  }
}

export interface Paged<T> {
  data: T[];
  meta: { nextCursor: string | null; hasMore: boolean };
}

export function paged<T extends { id: string }>(rows: T[], limit: number): Paged<T> {
  const hasMore = rows.length > limit;
  const page = hasMore ? rows.slice(0, limit) : rows;
  return {
    data: page,
    meta: { hasMore, nextCursor: hasMore ? encodeCursor(page[page.length - 1].id) : null },
  };
}

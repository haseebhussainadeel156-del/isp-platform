import type { Prisma, PrismaClient, ActorType, AuditOutcome } from '@isp/database';

/** Works with both a Prisma transaction client and the root client. */
export type AuditDb = Pick<PrismaClient, 'auditEvent'> | Pick<Prisma.TransactionClient, 'auditEvent'>;

export interface AuditInput {
  tenantId: string | null;
  branchId?: string | null;
  actorType: ActorType;
  actorUserId?: string | null;
  actorMembershipId?: string | null;
  action: string;
  resourceType?: string | null;
  resourceId?: string | null;
  outcome?: AuditOutcome;
  ip?: string | null;
  userAgent?: string | null;
  correlationId?: string | null;
  metadata?: Record<string, unknown> | null;
}

/** Field-level redaction policy: any matching key has its value replaced before persistence. */
export const SENSITIVE_KEY =
  /(pass(word|phrase)?|secret|token|authorization|cookie|api[-_]?key|private[-_]?key|totp|otp|mfa[-_]?secret|recovery[-_]?code|shared[-_]?secret|credential|card[-_]?number|cvv|pin)/i;

const MAX_DEPTH = 6;

/**
 * Removes secrets from audit metadata. Defence in depth: callers should not
 * pass secrets in the first place, but this guarantees they never land in an
 * append-only table that is hard to erase later.
 */
export function redact(value: unknown, depth = 0): unknown {
  if (value === null || value === undefined) return value ?? null;
  if (depth > MAX_DEPTH) return '[truncated]';
  if (typeof value === 'string') return value.length > 2000 ? `${value.slice(0, 2000)}…` : value;
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map((item) => redact(item, depth + 1));
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
      out[key] = SENSITIVE_KEY.test(key) ? '[redacted]' : redact(val, depth + 1);
    }
    return out;
  }
  return String(value);
}

/** Appends one audit event. MUST be called inside the same transaction as the change it records. */
export async function writeAudit(db: AuditDb, input: AuditInput): Promise<void> {
  const metadata =
    input.metadata === undefined || input.metadata === null
      ? undefined
      : (redact(input.metadata) as Prisma.InputJsonValue);
  await db.auditEvent.create({
    data: {
      tenantId: input.tenantId,
      branchId: input.branchId ?? null,
      actorType: input.actorType,
      actorUserId: input.actorUserId ?? null,
      actorMembershipId: input.actorMembershipId ?? null,
      action: input.action,
      resourceType: input.resourceType ?? null,
      resourceId: input.resourceId ?? null,
      outcome: input.outcome ?? 'SUCCESS',
      ip: input.ip ?? null,
      userAgent: input.userAgent ? input.userAgent.slice(0, 400) : null,
      correlationId: input.correlationId ?? null,
      metadata,
    },
  });
}

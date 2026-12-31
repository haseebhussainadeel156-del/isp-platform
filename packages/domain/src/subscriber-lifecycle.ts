/**
 * Subscriber & Service lifecycle state machines (F1, F4 / Master Plan Appendix A).
 * Normalization helpers for duplicate detection (F3), custom field validation (F1),
 * and renewal idempotency keys (F4).
 */

export type SubscriberAccountState = 'PROSPECT' | 'ACTIVE' | 'SUSPENDED' | 'TERMINATED';
export type AccountTransitionCommand = 'ACTIVATE' | 'SUSPEND' | 'RECONNECT' | 'TERMINATE';

export type ServiceLifecycleState =
  | 'DRAFT'
  | 'PENDING_PROVISIONING'
  | 'ACTIVE'
  | 'GRACE'
  | 'SUSPENDED'
  | 'EXPIRED'
  | 'FAILED'
  | 'TERMINATED';

export type ServiceTransitionCommand =
  | 'REQUEST_PROVISIONING'
  | 'MARK_PROVISIONED'
  | 'MARK_PROVISIONING_FAILED'
  | 'ENTER_GRACE'
  | 'EXIT_GRACE'
  | 'SUSPEND'
  | 'RECONNECT'
  | 'EXPIRE'
  | 'RENEW'
  | 'TERMINATE';

export class InvalidStateTransitionError extends Error {
  constructor(
    readonly entity: 'SUBSCRIBER' | 'SERVICE',
    readonly fromState: string,
    readonly command: string,
    message?: string,
  ) {
    super(message ?? `Invalid ${entity} transition: cannot run "${command}" from state "${fromState}".`);
    this.name = 'InvalidStateTransitionError';
  }
}

const ACCOUNT_TRANSITIONS: Record<
  SubscriberAccountState,
  Partial<Record<AccountTransitionCommand, SubscriberAccountState>>
> = {
  PROSPECT: { ACTIVATE: 'ACTIVE', TERMINATE: 'TERMINATED' },
  ACTIVE: { SUSPEND: 'SUSPENDED', TERMINATE: 'TERMINATED' },
  SUSPENDED: { RECONNECT: 'ACTIVE', TERMINATE: 'TERMINATED' },
  TERMINATED: { RECONNECT: 'ACTIVE' },
};

const SERVICE_TRANSITIONS: Record<
  ServiceLifecycleState,
  Partial<Record<ServiceTransitionCommand, ServiceLifecycleState>>
> = {
  DRAFT: { REQUEST_PROVISIONING: 'PENDING_PROVISIONING', TERMINATE: 'TERMINATED' },
  PENDING_PROVISIONING: {
    MARK_PROVISIONED: 'ACTIVE',
    MARK_PROVISIONING_FAILED: 'FAILED',
    TERMINATE: 'TERMINATED',
  },
  FAILED: { REQUEST_PROVISIONING: 'PENDING_PROVISIONING', TERMINATE: 'TERMINATED' },
  ACTIVE: {
    ENTER_GRACE: 'GRACE',
    SUSPEND: 'SUSPENDED',
    EXPIRE: 'EXPIRED',
    RENEW: 'ACTIVE',
    TERMINATE: 'TERMINATED',
  },
  GRACE: {
    EXIT_GRACE: 'ACTIVE',
    SUSPEND: 'SUSPENDED',
    EXPIRE: 'EXPIRED',
    RENEW: 'ACTIVE',
    TERMINATE: 'TERMINATED',
  },
  SUSPENDED: {
    RECONNECT: 'ACTIVE',
    EXPIRE: 'EXPIRED',
    RENEW: 'ACTIVE',
    TERMINATE: 'TERMINATED',
  },
  EXPIRED: {
    RENEW: 'ACTIVE',
    TERMINATE: 'TERMINATED',
  },
  TERMINATED: { RECONNECT: 'ACTIVE' },
};

export function transitionAccountState(
  from: SubscriberAccountState,
  command: AccountTransitionCommand,
): SubscriberAccountState {
  const next = ACCOUNT_TRANSITIONS[from]?.[command];
  if (!next) throw new InvalidStateTransitionError('SUBSCRIBER', from, command);
  return next;
}

export function transitionServiceState(
  from: ServiceLifecycleState,
  command: ServiceTransitionCommand,
): ServiceLifecycleState {
  const next = SERVICE_TRANSITIONS[from]?.[command];
  if (!next) throw new InvalidStateTransitionError('SERVICE', from, command);
  return next;
}

export function allowedServiceCommands(state: ServiceLifecycleState): ServiceTransitionCommand[] {
  return Object.keys(SERVICE_TRANSITIONS[state] ?? {}) as ServiceTransitionCommand[];
}

export function allowedAccountCommands(state: SubscriberAccountState): AccountTransitionCommand[] {
  return Object.keys(ACCOUNT_TRANSITIONS[state] ?? {}) as AccountTransitionCommand[];
}

// --- Normalization helpers for F3 duplicate detection ---

export function normalizePhone(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const digits = raw.replace(/[^\d+]/g, '').replace(/(?!^)\+/g, '');
  if (!digits) return null;
  // Normalize leading 00 international prefix to +
  return digits.startsWith('00') ? `+${digits.slice(2)}` : digits;
}

export function normalizeEmail(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim().toLowerCase();
  return trimmed || null;
}

export function normalizeIdentityNumber(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const cleaned = raw.replace(/[\s-]/g, '').toUpperCase();
  return cleaned || null;
}

export function normalizeUsername(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim().toLowerCase();
  return trimmed || null;
}

// --- Renewal idempotency key helper (F4) ---

export function buildRenewalIdempotencyKey(serviceId: string, periodKey: string): string {
  return `renew:${serviceId}:${periodKey}`;
}

export function buildPeriodKey(start: Date, end: Date): string {
  return `${start.toISOString().slice(0, 10)}..${end.toISOString().slice(0, 10)}`;
}

// --- Custom field validation (F1) ---

export type CustomFieldType = 'TEXT' | 'NUMBER' | 'BOOLEAN' | 'DATE' | 'SELECT';

export interface CustomFieldDef {
  readonly key: string;
  readonly label: string;
  readonly fieldType: CustomFieldType;
  readonly required: boolean;
  readonly options?: readonly string[];
  readonly validationRegex?: string | null;
  readonly enabled: boolean;
}

export type CustomFieldValidationResult =
  | { ok: true; values: Record<string, string | number | boolean | null> }
  | { ok: false; errors: Record<string, string> };

export function validateCustomFieldValues(
  defs: readonly CustomFieldDef[],
  input: Readonly<Record<string, unknown>> | null | undefined,
): CustomFieldValidationResult {
  const source = input ?? {};
  const errors: Record<string, string> = {};
  const out: Record<string, string | number | boolean | null> = {};
  const defsByKey = new Map(defs.filter((d) => d.enabled).map((d) => [d.key, d]));

  for (const key of Object.keys(source)) {
    if (!defsByKey.has(key)) {
      errors[key] = `Unknown custom field "${key}".`;
    }
  }

  for (const def of defsByKey.values()) {
    const raw = source[def.key];
    if (raw === undefined || raw === null || raw === '') {
      if (def.required) errors[def.key] = `"${def.label}" is required.`;
      else out[def.key] = null;
      continue;
    }

    switch (def.fieldType) {
      case 'TEXT': {
        if (typeof raw !== 'string') {
          errors[def.key] = `"${def.label}" must be text.`;
          break;
        }
        if (def.validationRegex) {
          try {
            if (!new RegExp(def.validationRegex).test(raw)) {
              errors[def.key] = `"${def.label}" does not match the required format.`;
              break;
            }
          } catch {
            errors[def.key] = `"${def.label}" has an invalid server regex configuration.`;
            break;
          }
        }
        out[def.key] = raw.trim();
        break;
      }
      case 'NUMBER': {
        const num = typeof raw === 'number' ? raw : Number(raw);
        if (!Number.isFinite(num)) {
          errors[def.key] = `"${def.label}" must be a valid number.`;
          break;
        }
        out[def.key] = num;
        break;
      }
      case 'BOOLEAN': {
        if (typeof raw !== 'boolean') {
          errors[def.key] = `"${def.label}" must be true or false.`;
          break;
        }
        out[def.key] = raw;
        break;
      }
      case 'DATE': {
        if (typeof raw !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
          errors[def.key] = `"${def.label}" must be a date in YYYY-MM-DD format.`;
          break;
        }
        out[def.key] = raw;
        break;
      }
      case 'SELECT': {
        const opts = def.options ?? [];
        if (typeof raw !== 'string' || !opts.includes(raw)) {
          errors[def.key] = `"${def.label}" must be one of: ${opts.join(', ')}.`;
          break;
        }
        out[def.key] = raw;
        break;
      }
    }
  }

  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return { ok: true, values: out };
}

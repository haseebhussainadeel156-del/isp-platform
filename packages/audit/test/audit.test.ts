import { describe, expect, it, vi } from 'vitest';
import { redact, writeAudit, type AuditDb } from '../src';

describe('@isp/audit', () => {
  it('redacts fake secrets deeply across nested objects and arrays', () => {
    const clean = redact({
      email: 'alice@example.com',
      password: 'super-secret-password',
      nested: {
        apiKey: 'sk_live_12345',
        authorization: 'Bearer eyJhbGciOi...',
        recoveryCode: 'ABCD-EFGH-JKLM',
        sharedSecret: 'radius-secret',
        safe: 'keep-me',
      },
      items: [{ totp: '123456', label: 'item-1' }],
    });

    const serialized = JSON.stringify(clean);
    expect(serialized).not.toContain('super-secret-password');
    expect(serialized).not.toContain('sk_live_12345');
    expect(serialized).not.toContain('Bearer eyJhbGciOi');
    expect(serialized).not.toContain('ABCD-EFGH-JKLM');
    expect(serialized).not.toContain('radius-secret');
    expect(serialized).not.toContain('123456');
    expect(serialized).toContain('alice@example.com');
    expect(serialized).toContain('keep-me');
    expect(serialized).toContain('item-1');
  });

  it('threads correlationId and propagates write failures so caller transactions roll back', async () => {
    const create = vi.fn().mockResolvedValue({});
    const okDb: AuditDb = { auditEvent: { create } as unknown as AuditDb['auditEvent'] };

    await writeAudit(okDb, {
      tenantId: 't-1',
      actorType: 'USER',
      actorUserId: 'u-1',
      action: 'settings.updated',
      correlationId: 'req-abc-123',
      metadata: { key: 'tenant.currency', token: 'must-redact' },
    });

    expect(create).toHaveBeenCalledTimes(1);
    const arg = create.mock.calls[0][0].data;
    expect(arg.correlationId).toBe('req-abc-123');
    expect(arg.metadata).toEqual({ key: 'tenant.currency', token: '[redacted]' });

    const failingDb: AuditDb = {
      auditEvent: {
        create: vi.fn().mockRejectedValue(new Error('audit storage down')),
      } as unknown as AuditDb['auditEvent'],
    };
    await expect(
      writeAudit(failingDb, {
        tenantId: 't-1',
        actorType: 'SYSTEM',
        action: 'money.posted',
      }),
    ).rejects.toThrow('audit storage down');
  });
});

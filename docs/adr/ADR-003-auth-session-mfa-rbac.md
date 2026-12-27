# ADR-003: Authentication, Sessions, MFA, and Parent-Bounded RBAC (C-21)

**Status:** Accepted (Phase 1)  
**Date:** 2026-12-27

## Context
ISP staff, resellers, sub-dealers, and Platform Owners require strong authentication, instant revocation on compromise or offboarding, and delegation rules ensuring no subordinate can ever exceed their creator's authority.

## Decision
1. **Passwords:** Argon2id (`memoryCost: 19456`, `timeCost: 2`, `parallelism: 1`) with timing-equalised login failure handling and dual IP + email rate limiting.
2. **Sessions & Tokens:** HTTP-only cookie carrying a short-lived signed JWT (`HS256`) backed by a `sessions` table row (`sid`). Revoking the session row invalidates the token immediately. Users can list and revoke their own active sessions.
3. **MFA & Recovery:** TOTP (`otpauth`) with AES-256-GCM encrypted secret at rest. Enrollment issues 10 single-use recovery codes stored strictly as SHA-256 hashes in `mfa_recovery_codes` and consumed atomically to prevent replay.
4. **Password Reset:** Short-lived, single-use hashed token in `password_reset_tokens`. Request endpoint returns an identical generic response regardless of email existence (anti-enumeration); confirm revokes all active sessions.
5. **Parent-Bounded RBAC (C-21):**
   - `effective = granted ∩ parent_effective` computed recursively up the creator chain.
   - `AuthGuard` re-computes `effective` from PostgreSQL on every request:
     - **Loss** takes effect **immediately** (`403 FORBIDDEN`).
     - **Gain** requires explicit relogin (`403 PERMISSION_RELOGIN_REQUIRED`) and emits `rbac.relogin_required`.
   - Permission/template APIs return caller-ceiling flags so the UI greys out non-assignable permissions.
6. **Platform Owner Context Switch:** Unswitched sessions hold `tenant_id = NULL` and cannot read tenant books. Entering an ISP workspace requires `POST /v1/platform/switch-tenant` with a mandatory `reason`, issuing a single-tenant session audited with `platform.tenant_context_entered` / `exited`.

## Consequences
- **Positive:** Instant lock-out, zero silent privilege escalation, full auditability across every auth and delegation event.
- **Trade-off:** Extra DB lookup per request for live permission chain evaluation (negligible at 5k–20k scale; revisit only if Phase 4 load benchmarks warrant bounded caching).

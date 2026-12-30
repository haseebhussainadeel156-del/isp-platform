# Deferred / Future Items (Intentionally Skipped for Now)

**Created:** 2026-12-30  
**Source:** [CODE_AUDIT_GAPS.md](./CODE_AUDIT_GAPS.md)

These items are intentionally skipped during the current fix pass because the underlying service/feature is not configured yet (e.g., MFA, SMTP/email, S3/malware scanning, live router hardware, vendor billing) or represents a larger future milestone. Revisit this list when turning those features on for production.

---

## 1. MFA & Related 2-Step Login Security (Skipped — MFA not configured yet)
- [ ] Enforce `org.require_mfa` and `branch.require_mfa` on login / protected routes (`apps/api/src/auth/auth.service.ts`, `auth.guard.ts`).
- [ ] Require valid TOTP code on `POST /auth/mfa/recovery-codes/regenerate` (`apps/api/src/auth/auth.service.ts:808-840`).
- [ ] Add `POST /auth/mfa/disable` (and admin MFA reset) endpoint (`apps/api/src/auth/auth.controller.ts`).
- [ ] Audit `401 MFA_REQUIRED` failed login step (`apps/api/src/auth/auth.service.ts:149-152`).
- [ ] Build frontend Account Security page for MFA enrollment (`POST /auth/mfa/enroll`, `POST /auth/mfa/verify`), recovery code regeneration, and active session management (`GET /auth/sessions`, revoke endpoints).

## 2. Email / SMTP / Password Reset Delivery (Skipped — SMTP not configured yet)
- [ ] Build forgot-password & reset-password UI (`POST /auth/password-reset/request`, `POST /auth/password-reset/confirm`).
- [ ] Rate-limit `password-reset/request` per email, and rate-limit `password-reset/confirm` + `accept-invite` (`apps/api/src/auth/auth.controller.ts`).
- [ ] Avoid storing plaintext `resetUrl` token in `outbox_events.payload` (`apps/api/src/auth/auth.service.ts:646`) — encrypt or store token hash/reference when wiring real SMTP.
- [ ] Implement real email/SMS notification delivery drivers for dunning, password reset, and invite links in `packages/queue/src/process-event.ts`.

## 3. RADIUS / MikroTik / Live Network Provisioning (Phase 4)
- [ ] Replace stub policy compiler (`packages/domain/src/policy-compiler.ts`) with real MikroTik/vendor attribute compilation & FreeRADIUS integration.
- [ ] Handle `network.provisioning_requested`, `service.activation_requested`, `service.suspension_requested`, `service.reconnection_requested`, `service.terminated` against real NAS/RADIUS connectors in `packages/queue/src/process-event.ts`.
- [ ] Upgrade `computeSpecChecksum` in `packages/domain/src/policy-compiler.ts` from custom 64-bit hash to SHA-256 if used for integrity verification.

## 4. Storage, Files, Malware Scanning & PDFs
- [ ] Magic-byte inspection / virus scanning on file uploads (`apps/api/src/files/files.service.ts`).
- [ ] Quarantine release endpoint & `DELETE /files/:id` soft-delete/cleanup endpoint.
- [ ] Full File Manager UI (`POST /files`, `GET /files`, `GET /files/:id/download`) and subscriber document upload/verify/download UI.
- [ ] Deterministic PDF generation / immutable storage for invoices & receipts (`PHASE_3_SUBTASKS.md` I4).
- [ ] Secret reference listing/deletion UI & management (`secret_ref.*` in Vault/KMS).

## 5. Async Background Infrastructure & Scheduled Phase 3 Jobs
- [ ] Full per-tenant timezone-aware Phase 3 scheduler jobs (`apps/scheduler/src/scheduler.ts`):
  - 2-hour pending margin release job (C-17 / J3: `pendingBalanceMinor` → `availableBalanceMinor`)
  - Day −N renewal notice generation (I2)
  - Month-end renewal notice void sweep + customer credit restore (I2)
  - Automated billing run execution (I3)
  - Daily dunning evaluation + pre-due reminders + quiet hours + templates (I6)
  - Daily reconciliation & hygiene jobs (AR vs journals, receipt completeness, void sweep, cash drawer) (K3)
  - Expired export file cleanup (F6)
- [ ] Move large bulk jobs, CSV imports, and subscriber exports from synchronous HTTP execution to BullMQ worker batches (`apps/api/src/bulk-jobs`, `apps/api/src/imports`).

## 6. Deferred Schema Migrations & Large Feature Modules
- [ ] Add database FK constraints across legacy loose UUID columns (`Session`, `UserMembership`, `Invitation`, `Subscriber.partnerRef/branchId/areaId/ownerMembershipId`, `Partner.branchId/membershipId`, `Subscription`, `Invoice`, `JournalLine`, `ResellerPackageAssignment`, `CustomerPriceAgreement`, `Package.publishedVersionId`, `RadiusPolicy.publishedVersionId`) via a dedicated Prisma migration.
- [ ] Add `Subscription.cycleDays` column and distinct `FIXED_DATE_EXPIRY` handling (`schema.prisma`).
- [ ] Add `BulkJob.branchScopeId` and `ImportJob.branchScopeId` columns (`schema.prisma`).
- [ ] Add missing `AuditEvent` composite indexes (`correlationId`, `outcome`, `resourceType+resourceId`, `actorUserId`) and `Session` indexes (`membershipId`, `expiresAt`).
- [ ] Split `partners` UI into full dedicated `/partners/[id]` profile pages, Partner Tax Override (`C-25`) toggled by Platform Owner, and full Billing/Ledger sub-pages for all remaining 82 unwired endpoints (e.g. credit notes, write-offs, recovery, CoA, period close/reopen, P&L/Balance Sheet/AR Aging, collections by method/cashier/branch/partner, cash-flow statement, revenue-by-dimension, fix-first package-change delta pricing).
- [ ] Vendor billing, licensing, and MRR metrics (`C-03` / `C-16`).
- [ ] Payment gateway integrations & webhook handlers (`C-08`).
- [ ] Granular `platform.*` permission checks for multi-operator SaaS teams (`platform.controller.ts`).
- [ ] Full `i18n.ts` extraction of all remaining JSX strings (`D-005` English-only today).
- [ ] `X-Tenant-Id` / `next.config` hardening and removing `http://localhost:3001/v1` fallback in production builds.

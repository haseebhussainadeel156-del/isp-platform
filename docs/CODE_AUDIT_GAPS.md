# Code Audit — Bugs, Gaps, Placeholders & Unwired Features

**Audited date:** 2026-12-30  
**Scope:** Full read-only audit of `apps/api/src`, `apps/web/src`, `apps/worker/src`, `apps/scheduler/src`, `packages/queue`, `packages/domain`, `packages/database/prisma/schema.prisma`, and cross-checks against `docs/DECISIONS_REGISTER.md`, `docs/PHASE_2_SUBTASKS.md`, and `docs/PHASE_3_SUBTASKS.md`.

> **Severity legend**
> - **Critical / Security** — security, cross-branch/tenant boundary, CSRF, auth, or data-integrity issue
> - **Bug** — broken math, wrong argument, accounting defect, unhandled 500, or wrong UI behavior
> - **Gap** — missing endpoint, missing field, missing CRUD, missing pagination/filter, or unwired UI
> - **Stub / Placeholder** — stale Phase 1/2 copy, raw JSON debug screen, or ignored worker/scheduler handler
> - **UX / Design** — confirmation dialogs, grouping, formatting, error states, permission polish

---

## Executive Summary (Top Issues to Fix First)

| Priority | Area | Issue | Where |
|---|---|---|---|
| **P0** | Security | `isp_csrf` cookie is set and documented, **but `X-CSRF-Token` is never validated on writes** | `apps/api/src/auth/cookies.ts`, `auth.guard.ts` |
| **P0** | Security | `AuthGuard` does not check `tenant.status === 'ACTIVE'` for regular staff sessions | `apps/api/src/auth/auth.guard.ts:124-156` |
| **P0** | Security | `org.require_mfa` / `branch.require_mfa` are seeded & editable, **never enforced** | `apps/api/src/auth/auth.service.ts` |
| **P0** | Security | Branch-scoped users can access/mutate other branches across `areas`, `subscribers`, `partners`, `billing`, `payments`, `bulk-jobs`, `imports` | Multiple services (listed below) |
| **P0** | Security | `bulk-jobs` `preview()` & `cancel()` only require `subscriber.subscriber.read` (read-only user can preview `BULK_TERMINATE` / cancel running jobs) | `apps/api/src/bulk-jobs/bulk-jobs.controller.ts` |
| **P0** | Security | `deleteSavedView` lets any tenant-wide user delete another user's `PERSONAL` saved view | `apps/api/src/search/search.service.ts:179-189` |
| **P0** | Accounting | **Trust collection never credits `1100` AR** (permanently overstates AR); mixed allocations route entire payment to `1200`/`4900` | `apps/api/src/payments/payments.service.ts:153-210,740-775` |
| **P0** | Accounting | **Mixed tax double-taxes inclusive components** (treats `INCLUSIVE` as exclusive) | `packages/domain/src/tax.ts:129-147` |
| **P0** | Accounting | **`profitAndLoss` claims `CASH_BASIS_C15` while summing accrual GL accounts** (violates C-15) | `apps/api/src/ledger/ledger.service.ts:472-525` |
| **P0** | Accounting | **`reverseActivation` skips `sourceType`/`iouCapMinor` checks and never decrements `pendingBalanceMinor`**; `withdrawWallet` omits `WalletJournalLine` | `apps/api/src/payments/payments.service.ts:612-650,839-935` |
| **P0** | Accounting | **`billing.service.ts` hardcodes `currency: 'USD'` and 3-day grace** on invoice creation; `createCreditNote` saves empty `lines: []` | `apps/api/src/billing/billing.service.ts:587-591,726-805` |
| **P0** | Reliability | **Zero Phase 3 scheduled jobs exist** (no 2h pending margin release, renewal notices, void sweep, billing run, dunning, reconciliation, export cleanup); `scheduler.ts` leaks advisory lock across pool | `apps/scheduler/src/scheduler.ts:1-68` |
| **P0** | Reliability | **`process-event.ts` ignores all Phase 2 & Phase 3 outbox events** (`default: ignored`) | `packages/queue/src/process-event.ts:38-66` |
| **P0** | Pricing | **No currency consistency check** across packages, reseller assignments, customer agreements, wallets, or ledger reports | `pricing.service.ts`, `partners.service.ts`, `ledger.service.ts` |
| **P0** | Pricing | Activation & renewal pass **`agreedMonthlyMinor` for both retail and wholesale**, defeating the wholesale floor check | `apps/api/src/subscribers/subscribers.service.ts:1143-1148,1311-1316` |
| **P1** | Error handling | Multiple `.parse()` calls, `as` casts, `Number(limit)`, and `BigInt(...)` throw **HTTP 500** instead of 400; `parseWith` double-nests `error.fields.fields` | Multiple controllers/services |
| **P1** | UI Coverage | **82 backend endpoints have zero frontend UI** (incl. Tax Config, MFA/Sessions/Password Reset, Files, Partner Tree/Edit/Wallet ops, Subscriber Edit/Add Service/Activate/Docs, Billing Runs/Invoices/Credit Notes/Write-offs, Manual Payments/Trust, Ledger CoA/Periods/P&L/Balance Sheet/AR Aging) | `apps/web/src/**` |

---

## 1. Cross-Cutting Backend Issues

- [ ] **Security** — `apps/api/src/auth/cookies.ts:5,12-13`, `apps/api/src/app.setup.ts:13`, `apps/api/src/main.ts:15`  
  `isp_csrf` cookie is generated/set and Swagger tells clients to send `X-CSRF-Token`, but **no guard/middleware validates `X-CSRF-Token`** on state-changing cookie-authenticated requests.
- [ ] **Bug** — `apps/api/src/common/zod.ts:22` + `apps/api/src/common/all-exceptions.filter.ts:27,54`  
  `parseWith` passes `{ fields: zodFields(...) }` into `AppError`'s `fields` slot, producing double-nested `{ error: { fields: { fields: { ... } } } }`.
- [ ] **Security** — Hardcoded `actorType: 'USER'` in `writeAudit(...)` even when a Platform Owner is switched into a tenant (`isSwitchedPlatformContext: true`):
  - `apps/api/src/branches/branches.service.ts:88,139`
  - `apps/api/src/areas/areas.service.ts:137,206,264,336,412,447,526`
  - `apps/api/src/staff/staff.service.ts:314,432`
  - `apps/api/src/files/files.service.ts:75,126`
  - `apps/api/src/packages/packages.service.ts:364,418,446,553,661,746`
  - `apps/api/src/policies/policies.service.ts:288,345,392,438,482,556,620,680,704`
  - `apps/api/src/pricing/pricing.service.ts:145,287`
  - `apps/api/src/search/search.service.ts:164`
- [ ] **Bug** — Raw `.parse()` calls throw unhandled `ZodError` → HTTP **500** instead of 400:
  - `apps/api/src/platform/tenant.service.ts:213,392`
  - `apps/api/src/branches/branches.service.ts:53`
  - `apps/api/src/staff/staff.service.ts:161`
  - `apps/api/src/files/files.service.ts:97`
  - `apps/api/src/settings/settings.service.ts:60,126,134,181,222`
- [ ] **Bug / Security** — Unvalidated `body as ...` / `Number(limit)` / `BigInt(...)` / Prisma enum casts returning HTTP **500**:
  - `apps/api/src/billing/billing.controller.ts:61,75,83,134,158,173` (line 158 `BigInt(String(...))` throws `SyntaxError`)
  - `apps/api/src/payments/payments.controller.ts:109`
  - `apps/api/src/ledger/ledger.controller.ts:74,97` (`limit=abc` → `take: NaN`)
  - `apps/api/src/bulk-jobs/bulk-jobs.controller.ts:30` & `bulk-jobs.service.ts:63`
  - `apps/api/src/imports/imports.controller.ts:43` & `imports.service.ts:98`
  - `apps/api/src/pricing/pricing.controller.ts:24-27,42-45` (non-UUID query params)
  - `apps/api/src/search/search.service.ts:133` (`entityType as ...`)
  - `apps/api/src/subscribers/subscribers.service.ts:465-467` (`status as ...`, raw UUIDs)
- [ ] **Bug** — `apps/api/src/health/health.controller.ts:14-21`  
  Returns HTTP **200 OK** with `status: 'degraded'` when the DB check fails (should return 503).

---

## 2. Platform, Auth, Dashboard & Organization

### `platform`
- [ ] **Gap** — `apps/api/src/platform/platform.controller.ts`  
  No `GET /tenants/:id`, `PATCH /tenants/:id`, or suspend/reactivate route (even though `TENANT_SUSPENDED` is checked everywhere and `platform.tenant.manage` exists in `packages/rbac/src/registry.ts:24`).
- [ ] **Security** — `apps/api/src/platform/tenant.service.ts:99-105`  
  In `directMode`, supplying `ownerPassword` for an email that already exists with `status: 'INVITED'` (e.g., in another tenant) sets global `status: 'ACTIVE'` and overwrites their `passwordHash`, bypassing the other tenant's invite. Also ignores `input.ownerName` for existing users.
- [ ] **Gap** — `apps/api/src/platform/tenant.service.ts:212-238,391-411`  
  `listTenants` lacks `status`/`q` filters; `platformAudit` lacks `tenantId`, `action`, `outcome`, `correlationId`, and date filters.
- [ ] **Bug** — `apps/api/src/platform/tenant.service.ts:221-224`  
  Root owner lookup (`take: 1`) has no `orderBy` (non-deterministic if multiple root memberships exist).
- [ ] **UX/Design** — `apps/api/src/platform/platform.controller.ts:22-72`  
  Uses `@PlatformOnly()` only; granular `platform.*` permissions in `@isp/rbac` are currently unused.

### `auth`
- [ ] **Security** — `apps/api/src/auth/auth.guard.ts:124-156`  
  Does not check `tenant.status === 'ACTIVE'` for non-Platform-Owner sessions (suspended tenant's existing sessions keep working).
- [ ] **Security** — `apps/api/src/auth/auth.service.ts:496,503,506` & `auth.guard.ts`  
  `org.require_mfa` and `branch.require_mfa` are never enforced on login or protected routes.
- [ ] **Security** — `apps/api/src/auth/auth.service.ts:808-840`  
  `regenerateRecoveryCodes` makes TOTP `code` optional even when `mfaEnabled` is true (stolen password alone can reset recovery codes).
- [ ] **Security** — `apps/api/src/auth/auth.controller.ts:76-108`  
  `password-reset/request` rate-limits by IP only (not email); `password-reset/confirm` and `accept-invite` have no rate limiting.
- [ ] **Security** — `apps/api/src/auth/auth.service.ts:646`  
  Plaintext reset token (`resetUrl`) is written into `outbox_events.payload`.
- [ ] **Gap** — `apps/api/src/auth/auth.controller.ts:166-192`  
  No `POST /auth/mfa/disable` (or admin MFA reset) endpoint.
- [ ] **Bug** — `apps/api/src/auth/auth.service.ts:368-395`  
  `me()` populates `tenantName`/`tenantSlug` only when `auth.membershipId && auth.tenantId`; returns `null` for switched Platform Owners (`membershipId: null`).
- [ ] **Bug** — `apps/api/src/auth/auth.service.ts:149-152`  
  Throws `401 MFA_REQUIRED` without writing an audit event; `void mfaMethod;` is dead code.
- [ ] **UX/Design** — `apps/api/src/auth/auth.service.ts:437`  
  `acceptInvite` runs Argon2 `hashPassword` unconditionally even when `alreadyActive` is true and the hash is discarded.
- [ ] **Bug** — `apps/api/src/auth/auth.guard.ts:242-244`  
  `safeAudit` silently swallows audit failures with empty `catch {}`.
- [ ] **Schema** — `packages/database/prisma/schema.prisma:280-296` (`Session`)  
  No FK constraints on `tenantId`/`membershipId`/`branchId` and no indexes on `membershipId` or `expiresAt`.

### `dashboard`
- [ ] **Bug / Gap** — `apps/api/src/dashboard/dashboard.controller.ts:39-52`  
  For branch-scoped users, `branches`/`staff`/`activeStaff` are branch-scoped, while `auditEvents` and `files` count tenant-wide.

### `branches`
- [ ] **Gap** — `apps/api/src/branches/branches.service.ts:53`  
  No `status`/`q` filters on `list()`.
- [ ] **Security** — `apps/api/src/branches/branches.service.ts:125-157`  
  Branch-scoped user can deactivate their own branch; no check for HQ deactivation or active staff/subscribers; no `branch.updated` outbox event.

### `areas`
- [ ] **Security** — `apps/api/src/areas/areas.service.ts:464-556`  
  `getStaffScopes` and `setStaffScopes` perform **no `auth.branchId` check** (branch user can read/overwrite staff area scopes in other branches).
- [ ] **Security / Integrity** — `apps/api/src/areas/areas.service.ts:236-260`  
  `remove()` does not check `Subscriber.areaId` references (and no FK exists on `Subscriber.areaId`), so deleting an area orphans subscribers.
- [ ] **Gap** — `apps/api/src/areas/areas.service.ts:94,281`  
  `list()` and `listGroups()` have no pagination or filters; no `GET /areas/:id` or `GET /areas/groups/:id`.
- [ ] **Gap** — `apps/api/src/areas/areas.service.ts:216-229`  
  `area.updated` audit log omits `latitude`/`longitude` diffs.

### `staff` & `rbac`
- [ ] **Bug** — `apps/api/src/staff/staff.service.ts:118-127,195,388`  
  `invite()` and `update()` assume non-null `auth.membershipId!` and crash/fail for switched Platform Owners (`membershipId: null`).
- [ ] **Security** — `apps/api/src/staff/staff.service.ts:273-278`  
  Same cross-tenant `directMode` pre-activation bug as `createTenant` (overwrites global `passwordHash` of an existing `INVITED` user).
- [ ] **Gap** — `apps/api/src/staff/staff.service.ts:32-41`  
  Cannot edit staff `branchId`/`name` or re-enable a `DISABLED` membership.
- [ ] **Bug** — `apps/api/src/staff/staff.service.ts:556-635`  
  `disable()` without `reassignToMembershipId` silently freezes descendant effective permissions with no warning/count returned.
- [ ] **UX / Perf** — `apps/api/src/staff/staff.service.ts:143,161-183`  
  N+1 sequential `rbac.effectiveFor()` calls in `list()`; no `status`/`branchId`/`q` filters.
- [ ] **Bug** — `apps/api/src/staff/staff.service.ts:82,88`  
  `resolveGrant` places `{ unknown }` / `{ exceeding }` in the `fields` slot.
- [ ] **Bug** — `apps/api/src/rbac/rbac.service.ts:59`  
  Missing parent membership row breaks chain **fail-open** (no further ceiling) instead of fail-closed (`[]`).
- [ ] **Schema** — `packages/database/prisma/schema.prisma:208-221`  
  No FKs on `UserMembership.roleTemplateCode`, `UserMembership.createdByUserId`, or `Invitation.createdByUserId`.

### `settings`, `audit`, `files`, `search`
- [ ] **Bug (dead code)** — `apps/api/src/settings/settings.service.ts:125-133`  
  `updateBranch()` validates `secret_ref.*` keys, then falls through to `!isBranchSettingKey(key)` and always throws 404.
- [ ] **Gap** — `apps/api/src/settings/settings.service.ts:33-45,180-214`  
  No endpoint to list or delete saved `secret_ref.*` entries; `secret_ref_updated` audit omits `before` value.
- [ ] **Schema / Gap** — `packages/database/prisma/schema.prisma:313-336` & `apps/api/src/audit/audit.controller.ts:11-35`  
  Missing indexes on `(tenantId, correlationId)`, `(tenantId, outcome)`, `(tenantId, resourceType, resourceId)`, `(tenantId, actorUserId)`; missing filters (`actorUserId`, `resourceType`, `resourceId`, `from`/`to`); cursor lookup relies on RLS without explicit `tenantId`.
- [ ] **Gap** — `apps/api/src/files/files.service.ts:40,105,120`  
  No `DELETE /files/:id` (despite `system.file.delete` permission existing), no quarantine release endpoint, no `GET /files/:id`, no `list()` filters, `toDto()` omits `uploadedByUserId`.
- [ ] **Security** — `apps/api/src/files/files.service.ts:46-52`  
  Trusts client MIME header + extension without magic-byte sniffing.
- [ ] **Bug** — `apps/api/src/files/files.service.ts:162-164`  
  `download()` empty `catch {}` hides all storage I/O errors as `404 FILE_CONTENT_MISSING`.
- [ ] **Security** — `apps/api/src/search/search.service.ts:179-189`  
  `deleteSavedView` allows any tenant-wide user (`auth.branchId === null`) to delete another user's `PERSONAL` saved view, and writes **no audit event**.
- [ ] **Bug** — `apps/api/src/search/search.service.ts:154`  
  Tenant-wide user creating `SHARED_BRANCH` view stores `branchId: null`, making it invisible to every branch.
- [ ] **Gap** — `apps/api/src/search/search.controller.ts` & `search.service.ts:46,59,73,93`  
  All 4 routes require `subscriber.subscriber.read` (blocking package/partner/staff-only users); `globalSearch` ignores `StaffAreaScope`, silently caps at 15/10 with no truncation flag, misses `emailNormalized`/`identityNormalized`/service `username`; no `PATCH /saved-views/:id`; list/create expose raw `tenantId`.

---

## 3. Catalog: `packages`, `policies`, `pricing`

### `packages`
- [ ] **Bug** — `apps/api/src/packages/packages.service.ts:209-216`  
  `validateReferences` does not verify `radiusPolicyVersionId` has `state === 'PUBLISHED'` (can publish against a `DRAFT`/`SUPERSEDED` policy).
- [ ] **Gap** — `apps/api/src/packages/packages.service.ts:697-727`  
  Published snapshot JSON omits `renewalLimit`, `trialEligible`, burst threshold/time fields, `eligibleBranchIds`, `eligibleAreaIds`, `changeNotes`. `serializeVersion` omits `publishedByUserId`.
- [ ] **Bug** — `apps/api/src/packages/packages.service.ts:432`  
  `update()` returns raw Prisma row (exposing `tenantId` & raw dates).
- [ ] **Bug** — `apps/api/src/packages/packages.service.ts:171-183`  
  `validateBillingCycle` accepts invalid `fixedExpiryMonth`/`fixedExpiryDay` combos (e.g., Feb 31).
- [ ] **Gap** — `apps/api/src/packages/packages.service.ts:233-259,436`  
  No pagination or filters on `list()`; hardcodes `versions: { take: 5 }`; no `DELETE` draft version or `unarchive` endpoint; `archive()` doesn't check active subscribers or emit an outbox event.
- [ ] **Schema** — `packages/database/prisma/schema.prisma:534,588`  
  No FKs on `Package.publishedVersionId` or `PackageVersion.publishedByUserId`.

### `policies`
- [ ] **Stub/Placeholder** — `packages/domain/src/policy-compiler.ts:132-324`  
  Explicit preview stub compiler (`GENERIC_RFC` emits warnings; `vrf`/`routingRealm` emit INFO only; `DNS-Server`/`quotaProfile` emit `vendor: 'PREVIEW'`).
- [ ] **Security** — `apps/api/src/policies/policies.controller.ts:74-84`  
  `POST /policies/:id/versions/:versionId/preview` **mutates DB + writes audit** while requiring only `catalog.policy.read`.
- [ ] **Bug** — `apps/api/src/policies/policies.service.ts:359`  
  `update()` returns raw Prisma row (exposing `tenantId`).
- [ ] **Bug** — `packages/domain/src/allocation.ts:131`  
  `LOWEST_RATE` overlap strategy compares only `downloadKbps`, ignoring `uploadKbps` ties.
- [ ] **Bug** — `apps/api/src/policies/policies.service.ts:719-733`  
  `evaluateAllocations` silently falls back to latest **DRAFT** version and ignores `ARCHIVED` status.
- [ ] **Gap** — `apps/api/src/policies/policies.service.ts:127-153,199,363`  
  No pagination/status/search filters on `list()`; `createVersion()` clones latest version instead of `publishedVersionId`; no `DELETE` draft version endpoint; `toVersion` omits `previewedByUserId`/`publishedByUserId` (and no FKs).
- [ ] **UX/Design** — `packages/domain/src/policy-compiler.ts:89-103`  
  Custom non-cryptographic 64-bit hash used for `computeSpecChecksum` instead of SHA-256.

### `pricing`
- [ ] **Security / Integrity** — `apps/api/src/pricing/pricing.service.ts:96-140,210-282` & `schema.prisma:596-636`  
  No FK constraints AND no tenant existence checks for `resellerRef` / `subscriberRef` (accepts arbitrary UUIDs).
- [ ] **Bug (Currency Mixing)** — `apps/api/src/pricing/pricing.service.ts:104-118,237-259,349-384`  
  Never validates currency match between `PackageVersion`, `ResellerPackageAssignment`, and `CustomerPriceAgreement` — compares/prorates raw minor units across different currencies.
- [ ] **Bug** — `apps/api/src/pricing/pricing.service.ts:362-370`  
  `resolve()` ignores `resellerRef` when matching customer price agreements (agreement under Reseller A leaks onto Reseller B).
- [ ] **Bug** — `apps/api/src/pricing/pricing.service.ts:396-400`  
  `BigInt(...)` on `billing.price_step` lacks `Number.isInteger` guard (throws `RangeError` → 500 on non-integer).
- [ ] **Gap** — `apps/api/src/pricing/pricing.service.ts:66,103,179,225,344,383`  
  No pagination/active filters; allows overlapping effective-date ranges; falls back to latest DRAFT; `|| map.get('tenant.currency')` is unreachable because `PackageVersion.currency` defaults to `'USD'`; no `PATCH`/`DELETE`/expire endpoints; omits `createdByUserId` from DTOs.

---

## 4. CRM & Partners: `subscribers`, `partners`, `bulk-jobs`, `imports`

### `subscribers`
- [ ] **Bug** — `apps/api/src/subscribers/subscribers.service.ts:1143-1148,1311-1316`  
  `activateService` and `renewService` pass **`svc.agreedMonthlyMinor` as both retail and wholesale** into `computeProratedActivation(...)` with hardcoded `EXACT_MINOR_UNIT_POLICY(svc.currency, 2)`, defeating the below-wholesale floor check.
- [ ] **Bug** — `apps/api/src/subscribers/subscribers.service.ts:1161-1169`  
  `activateService` sets `anchorDay` for `CALENDAR_MONTH` but calculates `endAt = customDaysExpiry(startAt, input.days)` instead of `nextRollingAnchorDate`.
- [ ] **Bug** — `apps/api/src/subscribers/subscribers.service.ts:1350-1370,1535-1540`  
  `transitionService` never syncs subscriber account state on `TERMINATE` (despite its own comment); `renewService` never transitions a `SUSPENDED` subscriber back to `ACTIVE`.
- [ ] **Security** — `apps/api/src/subscribers/subscribers.service.ts:1068-1094,1117-1495`  
  `verifyDocument`, `activateService`, `renewService`, and `transitionService` omit `auth.branchId` scoping on the parent subscriber.
- [ ] **Security / Integrity** — `apps/api/src/subscribers/subscribers.service.ts:530-570,941-980`  
  `create()` skips tenant checks for `ownerMembershipId`/`partnerRef`; `update()` skips tenant checks for `areaId`/`ownerMembershipId`, skips duplicate check on contact/ID changes, and lacks `isUniqueViolation`; `createServiceTx` skips wholesale floor check (C-19).
- [ ] **Gap** — `apps/api/src/subscribers/subscribers.service.ts:104,122-145,248-281,803-850` & `schema.prisma:889-892`  
  `partnerRef` is accepted on create only — **missing from `updateSubscriberSchema`, list DTO, and 360° profile**, and lacks FK on `Subscriber` (same for `branchId`, `areaId`, `ownerMembershipId`). `updateSubscriberSchema` also omits `type`, `preferredLanguage`, `timezone`, `acquisitionSource`, `latitude`, `longitude`, `depositMinor`.
- [ ] **Gap** — `apps/api/src/subscribers/subscribers.service.ts`  
  No update/delete endpoints for services, notes, or documents; `depositMinor` never posts to ledger; `list()` search `q` misses `phoneNormalized`, `identityNumber`, and service `username`; `getProfile` silently caps sub-lists (`renewals: 10`, `history: 20`, `notes/documents/activity: 50`).
- [ ] **Stub / Placeholder** — `apps/api/src/subscribers/subscribers.service.ts:81-83,152-154,725,822,871,1192,1379` & `schema.prisma:783-787`  
  Stale Phase 2 placeholders remain: `NONE_PHASE_2` / `DRAFT_INVOICE_PHASE_3` / `PAID_REQUIRED_PHASE_3`, `dueSummaryPlaceholder`, empty `billing` message, `moneyMoved: false`, `"(money waits for Phase 3)"`.

### `partners`
- [ ] **Security** — `apps/api/src/partners/partners.service.ts:112,132,232,262,343,389,425`  
  `list()` scopes by `auth.branchId`, but `tree`, `getOne`, `update`, `reassignParent`, `getWalletStatement`, `listAssignments`, and `assignPackage` **do not**.
- [ ] **Security / Integrity** — `apps/api/src/partners/partners.service.ts:183-195` & `schema.prisma:1207-1208`  
  No tenant existence check or FK constraints for `Partner.branchId` or `Partner.membershipId`.
- [ ] **Security** — `apps/api/src/partners/partners.controller.ts:55-65`  
  `POST :id/reassign-parent` (admin downline migration) shares `partner.partner.update` with routine name/phone edits.
- [ ] **Bug** — `apps/api/src/partners/partners.service.ts:285-315,425-500`  
  `assignPackage` skips currency match validation; `reassignParent` only validates `target`'s own latest assignments (misses descendants and future-dated assignments).
- [ ] **Gap** — `apps/api/src/partners/partners.service.ts:30,53,358-390`  
  Hardcoded `.default('USD')`; wallet statement caps at `take: 100` with no pagination or opening/closing/debit/credit summary; **no API to set `PartnerWallet.iouCapMinor`**; `update()` audit omits `contactEmail`/`contactPhone` diffs.
- [ ] **Stub / Placeholder** — `partners.controller.ts:69`, `partners.service.ts:351,380`, `schema.prisma:1221`  
  Stale `"Phase 3 Shell"` / `"Schema ready for Phase 3 ledger postings"` strings.

### `bulk-jobs`
- [ ] **Security** — `apps/api/src/bulk-jobs/bulk-jobs.controller.ts:15,22,34,42,54`  
  `preview()` and `cancel()` require only `subscriber.subscriber.read` (no per-job write permission check).
- [ ] **Security** — `apps/api/src/bulk-jobs/bulk-jobs.service.ts:45-102,290-330`  
  No `auth.branchId` scoping on `list`, `getOne`, `run`, or `cancel` (`BulkJob` has no `branchScopeId`).
- [ ] **Bug** — `apps/api/src/bulk-jobs/bulk-jobs.service.ts:102,206,250-275`  
  `preview()` silently caps at `take: 2000`; `payload.reason` is never saved/logged; `BULK_SUSPEND`/`BULK_TERMINATE` never transition `SubscriberService` records or emit outbox events; `BULK_OWNER_CHANGE` writes no per-subscriber audit; runs synchronously in HTTP request; `list()` caps at `take: 50`.

### `imports`
- [ ] **Bug** — `apps/api/src/imports/imports.service.ts:62,140,200,345-375`  
  CSV template includes `username`, but import ignores it completely; duplicate check checks `phoneNormalized` only (misses email/ID); `UPDATE` mode silently drops `type`, `identityType`, `identityNumber`, `areaId`, `branchId`, `billingType`.
- [ ] **Security** — `apps/api/src/imports/imports.service.ts:84,98,187-191,336,486`  
  No `auth.branchId` scoping (`ImportJob` lacks `branchScopeId`); duplicate lookup on `UPDATE`/`SKIP` lacks `branchId` (can overwrite another branch's subscriber); out-of-scope `branch_code` is silently replaced with `auth.branchId`.
- [ ] **Gap** — `apps/api/src/imports/imports.service.ts:84,486,502`  
  Imports and exports run synchronously in HTTP request; storage write runs before DB transaction (orphans file on rollback); no pagination on `listImports`/`listExports`; exports cap at `take: 25_000` with no truncation flag.

---

## 5. Billing, Tax, Payments, Ledger, Worker & Scheduler

### `billing` & `tax`
- [ ] **Bug (Accounting)** — `packages/domain/src/tax.ts:129-147`  
  `MIXED` tax mode treats `INCLUSIVE` components as exclusive and adds them on top of `amountMinor` (double-taxing inclusive components).
- [ ] **Bug (Currency & Grace)** — `apps/api/src/billing/billing.service.ts:587,591`  
  `createAndOptionallyIssueInvoiceTx` hardcodes `currency: 'USD'` and `graceEndsAt: dueDate + 3 days` (ignoring subscription currency, `subscription.graceDays`, and `subscriber.creditTermsDays`).
- [ ] **Bug** — `apps/api/src/billing/billing.service.ts:288,389` & `schema.prisma:1466-1485`  
  `Subscription` has no `cycleDays` column; `FIXED_DATE_EXPIRY` behaves identically to `FIXED_DAYS`; `generateNotices` hardcodes `30` days; `executeBillingRun` always calls `nextRollingAnchorDate`.
- [ ] **Bug** — `apps/api/src/billing/billing.service.ts:360-470`  
  `executeBillingRun` wraps the entire loop in one DB transaction with no distributed lock — a single DB error aborts the transaction (`25P02`) for all remaining subscriptions.
- [ ] **Bug (Accounting)** — `apps/api/src/billing/billing.service.ts:726-805`  
  `createCreditNote` fetches `orig.lines` but creates credit notes with **empty `lines: []`**; always credits `1100` AR even on `PAID` invoices without handling `2100` customer credit/refunds or `PaymentAllocation`.
- [ ] **Bug** — `apps/api/src/billing/billing.service.ts:869-915`  
  `recoverWrittenOffInvoice` does not cap against remaining written-off balance, skips `StaffCashCustody`, and skips `PaymentAllocation`.
- [ ] **Bug** — `apps/api/src/billing/billing.service.ts:943-978`  
  `evaluateDunning` doesn't check `outstanding > 0`, runs `ON_DUE`/`GRACE_END` on `WRITTEN_OFF` invoices, uses `overdueDays === 0` (missed if job skips a day), hardcodes `>= 3` instead of `inv.graceEndsAt`, and lacks pre-due/quiet-hours/templates.
- [ ] **Gap** — `apps/api/src/billing/billing.service.ts:177,330,671,921-937`  
  `take: 100` with no pagination/filters/branch scoping; `checkUncollectedHistory` checks phone only (misses `identityNormalized`); **missing `writeAudit` calls** on 11 billing mutation methods; no FKs/tenant checks for `partnerId`/`subscriptionId` on `Subscription`/`Invoice`.
- [ ] **Gap (Policy Note)** — `packages/database/prisma/schema.prisma:1504-1515`  
  `TaxConfig` is tenant-unique (`tenantId @unique`) with no partner-level override yet (requires decision `C-25` if Platform-Owner-toggleable per-partner tax is desired).

### `payments`
- [ ] **Bug (Accounting)** — `apps/api/src/payments/payments.service.ts:153-210,740-775`  
  `trustActivate` posts Dr `1100` AR / Cr `4100` / Cr `2200`; `recordPayment` for trust collection posts Dr `1200` / Cr `4900` — **never crediting `1100` AR**. Also `isTrustCollection` triggers on *any* trust invoice, routing the entire payment (even mixed regular allocations) to `1200`/`4900`.
- [ ] **Bug** — `apps/api/src/payments/payments.service.ts:25,93-137`  
  `allocationStrategy: 'SPREAD'` is accepted by Zod but unimplemented (silently falls through to manual `allocations`, converting payments to 100% customer credit if empty).
- [ ] **Bug** — `apps/api/src/payments/payments.service.ts:612-650`  
  `withdrawWallet` updates `availableBalanceMinor` and GL, **but never inserts a `WalletJournalLine`**.
- [ ] **Bug** — `apps/api/src/payments/payments.service.ts:839-935`  
  `reverseActivation` doesn't check `orig.sourceType`, ignores `iouCapMinor`, never decrements `pendingBalanceMinor`, doesn't update linked `Invoice`/`StaffCashCustody`, and leaves dead `partnerByWalletId`.
- [ ] **Bug** — `apps/api/src/payments/payments.service.ts:652-740`  
  `trustActivate` ignores `effectiveFrom`/`effectiveTo` on rate lookup, ignores `TERMINATED` subscriber / `SUSPENDED` partner status, ignores currency mismatch, doesn't create/update `SubscriberService`, and has no arrears threshold warning (C-23).
- [ ] **Bug** — `apps/api/src/payments/payments.service.ts:346-410`  
  `confirmHandover` allows re-confirming `CONFIRMED`/`REVERSED` records and allows `handedOverMinor > amountMinor` (producing negative `discrepancyMinor` with status `PARTIAL`).
- [ ] **Security / Gap** — `apps/api/src/payments/payments.service.ts`  
  Missing `auth.branchId` scoping on `listPayments`, `listHandovers`, `recordPayment`, `confirmHandover`, `trustActivate`; no pagination (`take: 100`); no tenant checks for `partnerId`/`evidenceFileId`; no currency check in `transferWallet`; **no `writeAudit` on wallet/trust mutations**; hardcoded `.default('USD')`; `PaymentMethod.CREDIT_APPLY` is unimplemented.

### `ledger`
- [ ] **Bug (Accounting)** — `apps/api/src/ledger/ledger.service.ts:472-525`  
  `profitAndLoss` labels output `CASH_BASIS_C15` while summing accrual `REVENUE` accounts (including unpaid/trust invoices) and ignoring `CONTRA` `4900`.
- [ ] **Bug (Accounting)** — `apps/api/src/ledger/ledger.service.ts:498-520`  
  `balanceSheet` omits retained earnings (`REVENUE - EXPENSE`) and `4900` `CONTRA` (returns no `balanced` flag). All reports mix all currencies without grouping/filtering and lack `from`/`to`/`asOf` date filters.
- [ ] **Bug** — `apps/api/src/ledger/ledger.service.ts:571-623`  
  `runReconciliation` checks `WALLET_VS_JOURNAL` only (misses AR, receipt completeness, void sweep, cash drawer), duplicates open exceptions on every run, and writes no audit log.
- [ ] **Bug** — `apps/api/src/ledger/ledger.service.ts:101-125,215-280,395`  
  `resolveOpenPeriodTx` silently auto-creates `OPEN` periods for any date; `createPeriod` skips `startDate <= endDate` and overlap checks; `closePeriod` allows downgrading `HARD_CLOSE` → `SOFT_CLOSE` without reopen permission/reason; `reopenPeriod` allows reopening `OPEN` periods; `reverseJournalTx` allows reversing a reversal.
- [ ] **Gap** — `apps/api/src/ledger/ledger.service.ts:38,87,150,204,211,627`  
  Hardcoded `'USD'`; unpaginated `listExceptions` (`take: 100`) and `listJournals`; missing FKs/checks on `JournalLine`; missing `writeAudit` on `seedAccounts`; missing K1/K2 reports (collections by method/cashier/branch/partner, write-off log, recovery report, cash flow, revenue by dimension).

### `worker`, `queue`, `scheduler`
- [ ] **Stub / Placeholder** — `packages/queue/src/process-event.ts:38-66`  
  Only handles Phase 1 events. All Phase 2/3 events (`subscriber.registered`, `service.*`, `network.provisioning_requested`, `billing.dunning.*`) hit `default: ignored`.
- [ ] **Stub / Placeholder** — `apps/scheduler/src/scheduler.ts:1-68` & `apps/scheduler/src/main.ts:14`  
  Only emits a UTC `system.daily_tick`. Missing all Phase 3 jobs: **2h pending margin release (C-17)**, Day −N renewal notices, month-end void sweep, automated billing runs, dunning evaluation, daily reconciliation, and expired export cleanup.
- [ ] **Bug** — `apps/scheduler/src/scheduler.ts:34-66`  
  Runs `pg_try_advisory_lock` and `pg_advisory_unlock` as separate `$queryRaw` calls on Prisma's pool (risk of leaked session lock); use `pg_try_advisory_xact_lock` inside a transaction.
- [ ] **Bug** — `apps/worker/src/main.ts:35-38`  
  Per-tenant rate limit throws a generic `Error`, consuming retries and potentially sending healthy jobs to DLQ (should `moveToDelayed`).

---

## 6. Frontend Bugs, Gaps & UX Issues (`apps/web/src`)

### App Shell, Auth & Shared Libs
- [ ] **Bug** — `apps/web/src/components/AppShell.tsx:66-73`: `handleLogout` has `try/finally` without `catch` (unhandled rejection on logout error).
- [ ] **UX** — `apps/web/src/components/AppShell.tsx:96`: Sidebar active state uses exact `===`, so `/subscribers/[id]` doesn't highlight `Subscribers`.
- [ ] **UX** — `apps/web/src/components/AppShell.tsx:38-64`: Flat 19-item sidebar with no grouping, no `/account` security link, and no module entitlement gating; direct URL access fires failing queries instead of showing a forbidden state.
- [ ] **Bug** — `apps/web/src/app/login/page.tsx:37` & `apps/web/src/app/page.tsx:13`: Always redirect Platform Owners to `/dashboard` instead of `/platform`.
- [ ] **Gap** — `apps/web/src/app/login/page.tsx`: No "Forgot password" link/reset flow.
- [ ] **Stub** — `apps/web/src/app/layout.tsx:8`: Metadata still says `"— Phase 1 foundation"`.
- [ ] **UX** — `apps/web/src/lib/i18n.ts`: Covers nav/titles only; most labels/toasts/errors are hardcoded English JSX.
- [ ] **UX** — `apps/web/src/lib/api.ts:11`: Hardcoded `http://localhost:3001/v1` fallback; no shared `PagedResponse<T>` helper.
- [ ] **Gap** — `apps/web/src/app/accept-invite/page.tsx`: No confirm password field or link back to `/login`.

### Page-by-Page Issues
- [ ] **`/dashboard`** (`dashboard/page.tsx:33-38`): Renders raw camelCase keys (`activeStaff`, `auditEvents`); ignores `d.tenant` and `d.pendingRelogin`; shows no Phase 2/3 KPIs.
- [ ] **`/platform`** (`platform/page.tsx:53-86,232-265`):
  - `ownerPassword` wrongly marked `required` (blocks backend invite-link flow).
  - Create ISP omits `branchName`, `timezone`, `currency`, `locale`.
  - No cursor pagination on tenants/audit, no audit filters or metadata viewer.
- [ ] **`/branches`** (`branches/page.tsx`): No Edit/Deactivate modal (`PATCH /branches/:id`), no pagination.
- [ ] **`/areas`** (`areas/page.tsx:200-209,314-345,392-498`): Delete fires with no confirm dialog; no Edit Group modal; omits `sortOrder`/`latitude`/`longitude`/`status`; missing `ErrorState` on groups/staff/scopes queries.
- [ ] **`/packages`** (`packages/page.tsx`):
  - Missing Edit Package, Archive (confirm), Edit Draft Version, Snapshot viewer, `includeArchived` toggle.
  - Hardcodes `billingCycleDays = 30`; omits burst/priority/quota/fallback/fees/eligibility/policy fields; `taxFeeRules` only supports 1 `FORMULA` rule.
  - Sends `Number(...)` for BigInt minor units (precision loss), hardcodes `'USD'`, displays raw minor units.
- [ ] **`/policies`** (`policies/page.tsx`):
  - **Bug:** `previewResult` and `evalResult` aren't cleared when switching selected policy (shows previous policy's output).
  - Hardcodes `extraAttributes.value = 'preview-val'` and `daysOfWeek = [0..6]`; dumps raw `JSON.stringify` for preview & eval.
  - Missing Edit Policy, New/Edit Draft Version, Edit/Delete Allocation Rule, and `ErrorState` on `detailQuery`.
- [ ] **`/pricing`** (`pricing/page.tsx`):
  - Standalone demo calculator dumping raw `JSON.stringify`; zero UI for `reseller-assignments`, `customer-agreements`, or `resolve`. (Better moved inline into activation/renewal + partner/subscriber profiles.)
  - Hardcodes `'PKR'` and `decimals: currency === 'PKR' ? 0 : 2`; uses `Number(...)` for BigInt minor units.
- [ ] **`/subscribers`** (`subscribers/page.tsx`):
  - Hardcodes `invoiceBehavior: 'NONE_PHASE_2'`; omits `partnerRef`, `areaId`, `branchId`, `billingAddress`, `taxExempt`, `creditTermsDays`, `depositMinor`, `tags`, `customFields`, and initial service pricing/connection fields.
  - Missing `status`/`branchId`/`areaId` filters, pagination, and search debounce.
- [ ] **`/subscribers/[id]`** (`subscribers/[id]/page.tsx`):
  - Stale Phase 2 messages (`dueSummaryPlaceholder`, empty billing tab, `"no money moved in Phase 2"` toast); Overview dumps raw `JSON.stringify`.
  - Missing Edit subscriber, Account transition, Add Service, Activate Service (with proration preview), Document upload/verify/download, `s.renewals` display, decimal formatting, and confirm modal for `SUSPEND`/`TERMINATE`.
- [ ] **`/bulk-jobs`** (`bulk-jobs/page.tsx`): Zero UI permission guards; omits `BULK_OWNER_CHANGE`, `reason`, and branch/area/owner/ID filters; no item-level results viewer, no `ErrorState`, no confirm dialogs.
- [ ] **`/imports`** (`imports/page.tsx`):
  - **Bug:** `Execute` and `Retry Failed` lack `try/catch` (unhandled rejections).
  - Hardcodes `subscribers.csv` with textarea only (no file upload picker); no CSV template download, per-row error viewer, `columnMapping`, export filters, `ErrorState`, or import-vs-export permission guards.
- [ ] **`/partners`** (`partners/page.tsx`):
  - Flat table only (no Franchise/Dealer/Sub-Dealer subcategories, no tree view via `/partners/tree`, no `/partners/[id]` profile page, no Edit modal).
  - Stale `"Wallet Statement (Phase 3 Shell)"` copy; create form omits branch/member/email/phone/currency; rate form omits currency/effective dates/reason; hardcoded `'1800'`/`'2800'`; `Number(...)` BigInt precision loss; raw minor units; missing `ErrorState` and form reset on partner switch; zero wallet action UI.
- [ ] **`/billing`** (`billing/page.tsx`):
  - **Bug:** `Issue`, `Generate Day-7 Notices`, and `Void Sweep` lack `try/catch` (unhandled rejections).
  - `Generate Day-7 Notices` missing `billing.invoice.create` guard; `Void Sweep` missing confirm modal; KPI cards display raw minor units with no currency; missing `ErrorState`.
  - No UI for Tax Config, Subscriptions, Billing Runs, Invoice Create/Detail/Void/Credit Note/Write-off/Recover, Dunning, or Arrears Check.
- [ ] **`/payments`** (`payments/page.tsx`): Read-only list (no Record Payment, wallet ops, or Trust Activate/Reverse); handover only has one-click "Confirm Full" (no partial amount / discrepancy reason, no confirm modal, `Number(...)` BigInt loss, raw minor units, no `ErrorState`).
- [ ] **`/ledger`** (`ledger/page.tsx`):
  - **Bug:** `Run Reconciliation Check` lacks `try/catch`.
  - **Security/UX:** Sidebar gates on `finance.journal.read`, but page fires `finance.report.read` queries with no tab/button guards.
  - Missing CoA, Periods, Manual Journals/Detail/Reverse, P&L / Balance Sheet / AR Aging reports, Resolve Exception, `ErrorState`, and decimal formatting.
- [ ] **`/search`** (`search/page.tsx`): Hardcodes `entityType: 'SUBSCRIBERS'`; omits `columns` and Delete saved view; no search debounce; missing `ErrorState`; non-clickable package/partner/staff results.
- [ ] **`/staff`** (`staff/page.tsx`): `password` wrongly marked `required` (blocks invite-link flow); omits `branchId`, Edit Staff modal, Resend Invite, Disable confirm + `reassignToMembershipId`, and pagination.
- [ ] **`/roles`** (`roles/page.tsx`): Template cards show counts only (can't inspect permission codes); missing `ErrorState` on catalog tab.
- [ ] **`/settings`** (`settings/page.tsx`): `SettingEditor` doesn't sync `useState` on refetch, renders objects as `"[object Object]"`, doesn't guard `Number.isNaN`; missing `ErrorState` on entitlements tab; zero UI for branch-scoped settings.
- [ ] **`/audit`** (`audit/page.tsx`): No cursor pagination, filters not URL-backed, omits `resourceId`/actor IDs, no `metadata` detail drawer.

---

## 7. Docs vs Code Discrepancies

- [ ] `DECISIONS_REGISTER.md` **C-24** names permission `billing.payment.handover-confirm`; code uses `billing.handover.confirm` (`packages/rbac/src/registry.ts:97`, `payments.controller.ts:42`).
- [ ] `DECISIONS_REGISTER.md` **C-23** requires neutral uncollected-history check on **phone/ID** + arrears threshold warning on trust activation; code checks phone only and has no warning.
- [ ] `DECISIONS_REGISTER.md` **C-15** mandates **cash-basis** revenue; `ledger.service.ts` sums accrual revenue accounts while labeling P&L `CASH_BASIS_C15`.
- [ ] `PHASE_3_SUBTASKS.md` marks stage/sub-part headers `✅` while child bullets remain `⬜` and several listed deliverables are missing (see Sections 4–5 above).
- [ ] `PHASE_2_SUBTASKS.md` marks F5/F6 `✅` even though bulk jobs/imports/exports run synchronously inside HTTP requests and CSV `username` is ignored.

---

## 8. Backend Endpoints With Zero Frontend UI (82 total)

| Controller | Method & Endpoint | Permission / Auth | Purpose |
|---|---|---|---|
| `auth.controller.ts` | `POST /auth/password-reset/request` | `@Public()` | Request password reset token |
| `auth.controller.ts` | `POST /auth/password-reset/confirm` | `@Public()` | Confirm password reset & revoke sessions |
| `auth.controller.ts` | `GET /auth/sessions` | Authenticated | List active sessions |
| `auth.controller.ts` | `POST /auth/sessions/revoke-others` | Authenticated | Revoke other active sessions |
| `auth.controller.ts` | `POST /auth/sessions/:sessionId/revoke` | Authenticated | Revoke one session |
| `auth.controller.ts` | `POST /auth/mfa/enroll` | Authenticated | Start TOTP MFA enrollment |
| `auth.controller.ts` | `POST /auth/mfa/verify` | Authenticated | Verify MFA & issue recovery codes |
| `auth.controller.ts` | `POST /auth/mfa/recovery-codes/regenerate` | Authenticated | Regenerate MFA recovery codes |
| `branches.controller.ts` | `GET /branches/:id` | `organization.branch.read` | Single branch detail |
| `branches.controller.ts` | `PATCH /branches/:id` | `organization.branch.update` | Rename/deactivate branch |
| `areas.controller.ts` | `PATCH /areas/groups/:id` | `organization.area.manage` | Update area group & members |
| `staff.controller.ts` | `POST /staff/:membershipId/resend-invite` | `identity.user.invite` | Reissue staff invitation link |
| `staff.controller.ts` | `PATCH /staff/:membershipId` | `identity.user.update` | Edit staff role/permissions |
| `settings.controller.ts` | `GET /settings/branch/:branchId` | `system.settings.read` | List branch-scoped settings |
| `settings.controller.ts` | `PUT /settings/branch/:branchId/:key` | `system.settings.manage` | Update branch-scoped setting |
| `files.controller.ts` | `POST /files` | `system.file.upload` | Upload file |
| `files.controller.ts` | `GET /files` | `system.file.read` | List workspace files |
| `files.controller.ts` | `GET /files/:id/download` | `system.file.read` | Download file |
| `packages.controller.ts` | `GET /packages/:id/versions/:versionId` | `catalog.package.read` | Get pinned version snapshot |
| `packages.controller.ts` | `PATCH /packages/:id` | `catalog.package.update` | Update package metadata |
| `packages.controller.ts` | `POST /packages/:id/archive` | `catalog.package.archive` | Archive package |
| `packages.controller.ts` | `PATCH /packages/:id/versions/:versionId` | `catalog.package.update` | Edit draft package version |
| `policies.controller.ts` | `PATCH /policies/:id` | `network.policy.manage` | Update policy metadata/strategy |
| `policies.controller.ts` | `POST /policies/:id/versions` | `network.policy.manage` | Create draft policy version |
| `policies.controller.ts` | `PATCH /policies/:id/versions/:versionId` | `network.policy.manage` | Edit draft policy version |
| `policies.controller.ts` | `PATCH /policies/:id/allocations/:ruleId` | `network.policy.manage` | Edit allocation rule |
| `policies.controller.ts` | `DELETE /policies/:id/allocations/:ruleId` | `network.policy.manage` | Delete allocation rule |
| `pricing.controller.ts` | `GET /pricing/reseller-assignments` | `catalog.package.read` | List reseller package rates |
| `pricing.controller.ts` | `POST /pricing/reseller-assignments` | `catalog.price.assign` | Assign reseller package rate |
| `pricing.controller.ts` | `GET /pricing/customer-agreements` | `catalog.package.read` | List customer price agreements |
| `pricing.controller.ts` | `POST /pricing/customer-agreements` | `catalog.price.assign` | Create customer price agreement |
| `pricing.controller.ts` | `POST /pricing/resolve` | `catalog.package.read` | Resolve 3-layer effective price |
| `partners.controller.ts` | `GET /partners/tree` | `partner.partner.read` | Nested partner hierarchy tree |
| `partners.controller.ts` | `GET /partners/:id` | `partner.partner.read` | Single partner profile |
| `partners.controller.ts` | `PATCH /partners/:id` | `partner.partner.update` | Edit partner metadata/status |
| `subscribers.controller.ts` | `GET /subscribers/custom-fields` | `subscriber.subscriber.read` | List custom field definitions |
| `subscribers.controller.ts` | `POST /subscribers/custom-fields` | `subscriber.subscriber.update` | Create custom field definition |
| `subscribers.controller.ts` | `PATCH /subscribers/:id` | `subscriber.subscriber.update` | Edit subscriber |
| `subscribers.controller.ts` | `POST /subscribers/:id/transition` | `subscriber.subscriber.update` | Account state transition |
| `subscribers.controller.ts` | `POST /subscribers/:id/documents` | `subscriber.document.upload` | Attach uploaded document |
| `subscribers.controller.ts` | `POST /subscribers/:id/documents/:docId/verify` | `subscriber.document.verify` | Verify subscriber document |
| `subscribers.controller.ts` | `POST /subscribers/:id/services` | `subscriber.service.activate` | Add service to subscriber |
| `subscribers.controller.ts` | `POST /subscribers/:id/services/:serviceId/activate` | `subscriber.service.activate` | Preview/execute activation |
| `bulk-jobs.controller.ts` | `GET /bulk-jobs/:id` | `subscriber.subscriber.read` | Job items & checkpoint |
| `imports.controller.ts` | `GET /imports/template` | `subscriber.subscriber.import` | Download CSV template |
| `imports.controller.ts` | `GET /imports/:id` | `subscriber.subscriber.import` | Per-row import errors |
| `search.controller.ts` | `DELETE /saved-views/:id` | `subscriber.subscriber.read` | Delete saved view |
| `billing.controller.ts` | `GET /billing/tax-config` | `billing.tax.read` | Get tenant tax config |
| `billing.controller.ts` | `PUT /billing/tax-config` | `billing.tax.manage` | Update tenant tax config |
| `billing.controller.ts` | `POST /billing/tax-preview` | `billing.tax.read` | Preview tax calculation |
| `billing.controller.ts` | `GET /billing/subscriptions` | `billing.invoice.read` | List billing subscriptions |
| `billing.controller.ts` | `POST /billing/subscriptions` | `billing.invoice.create` | Create billing subscription |
| `billing.controller.ts` | `POST /billing/subscriptions/:id/reanchor` | `billing.invoice.create` | Reanchor subscription cycle |
| `billing.controller.ts` | `POST /billing/runs/execute` | `billing.invoice.issue` | Execute billing run |
| `billing.controller.ts` | `GET /billing/invoices/:id` | `billing.invoice.read` | Invoice detail & lines |
| `billing.controller.ts` | `POST /billing/invoices` | `billing.invoice.create` | Create draft/manual invoice |
| `billing.controller.ts` | `POST /billing/invoices/:id/void` | `billing.invoice.void` | Void invoice |
| `billing.controller.ts` | `POST /billing/invoices/:id/credit-note` | `billing.invoice.credit` | Issue credit note |
| `billing.controller.ts` | `POST /billing/invoices/:id/write-off` | `billing.writeoff.approve` | Write off invoice |
| `billing.controller.ts` | `POST /billing/invoices/:id/recover` | `billing.payment.create` | Recover written-off invoice |
| `billing.controller.ts` | `GET /arrears/check-history` | `subscriber.subscriber.read` | Uncollected-history check |
| `billing.controller.ts` | `POST /billing/dunning/evaluate` | `billing.invoice.read` | Evaluate overdue dunning |
| `payments.controller.ts` | `POST /payments` | `billing.payment.create` | Record manual payment |
| `payments.controller.ts` | `POST /wallets/:partnerId/deposit` | `partner.wallet.topup` | Partner wallet deposit |
| `payments.controller.ts` | `POST /wallets/:partnerId/admin-credit` | `partner.wallet.adjust` | Admin loan/promo credit |
| `payments.controller.ts` | `POST /wallets/:partnerId/transfer` | `partner.wallet.adjust` | Wallet transfer |
| `payments.controller.ts` | `POST /wallets/:partnerId/withdraw` | `partner.wallet.withdraw` | Wallet withdrawal |
| `payments.controller.ts` | `POST /trust/activate` | `subscriber.service.activate` | Trust activation |
| `payments.controller.ts` | `POST /trust/reverse/:journalId` | `finance.journal.reverse` | Reverse trust activation |
| `ledger.controller.ts` | `GET /ledger/accounts` | `finance.account.read` | List chart of accounts |
| `ledger.controller.ts` | `POST /ledger/accounts/seed` | `finance.account.manage` | Seed default CoA |
| `ledger.controller.ts` | `GET /ledger/periods` | `finance.account.read` | List accounting periods |
| `ledger.controller.ts` | `POST /ledger/periods` | `finance.period.close` | Create period |
| `ledger.controller.ts` | `POST /ledger/periods/:id/close` | `finance.period.close` | Soft/hard close period |
| `ledger.controller.ts` | `POST /ledger/periods/:id/reopen` | `finance.period.reopen` | Reopen closed period |
| `ledger.controller.ts` | `GET /ledger/journals/:id` | `finance.journal.read` | Journal lines/detail |
| `ledger.controller.ts` | `POST /ledger/journals` | `finance.journal.post` | Post manual journal |
| `ledger.controller.ts` | `POST /ledger/journals/:id/reverse` | `finance.journal.reverse` | Reverse journal entry |
| `ledger.controller.ts` | `GET /reports/profit-loss` | `finance.report.read` | Profit & Loss report |
| `ledger.controller.ts` | `GET /reports/balance-sheet` | `finance.report.read` | Balance Sheet report |
| `ledger.controller.ts` | `GET /reports/ar-aging` | `finance.report.read` | AR Aging report |
| `ledger.controller.ts` | `POST /reconciliation/exceptions/:id/resolve` | `finance.journal.post` | Resolve exception |

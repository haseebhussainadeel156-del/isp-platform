# FEATURE — Platform-Side Tenant Controls: Entitlements, Limits & Lifecycle

**Status:** Specified 2026-12-30 · ⬜ to build (Phases 1–3 already implemented per owner)
**Decision:** C-25 (see `DECISIONS_REGISTER.md`) · Relates to: C-03 (phased vendor packaging), C-12 (scale), C-16 (vendor world separate), C-21 (RBAC)
**Gap source:** Owner feedback — Platform panel could only create ISPs; no module grants, no limits (max resellers/subscribers/NAS…), no tenant edit/suspend.

---

## 1. Purpose (plain words)

As the Platform Owner (vendor), you need vendor-side controls over each ISP workspace **without** becoming an ISP operator:

- Turn modules on/off per ISP (sell editions incrementally — C-03 step 1)
- Set capacity limits per ISP (fair use + your future billing lever)
- Manage the tenant itself: rename, suspend, re-activate — always audited

The ISP keeps running its own business inside; you control the *contract envelope* around it.

## 2. Module Entitlements (per-tenant on/off)

| Module group | Controls |
|---|---|
| Core | CRM, packages, billing, cash payments (always ON — not disableable) |
| Network | RADIUS, NAS, policies, IPAM, MikroTik integration, service control |
| Partner | Reseller hierarchy, wallets, wholesale pricing, settlements |
| FTTH | OLT/ONU, topology, diagnostics |
| Enterprise | Multi-ISP features, public API, advanced reports, custom branding |
| Optional modules | Vouchers, prepaid cards, inventory, captive portal, attendance (lightweight HRM) |

Rules:
- **EN-1:** Entitlement state lives in `feature_entitlements` (table already in the entity catalog) keyed by (tenant, module) with changed-by/reason/audit.
- **EN-2:** Disabled module ⇒ workspace sidebar hides it AND the API denies its routes server-side (hiding UI is never authorization — §2.3-4).
- **EN-3:** Changes take effect on the **next request** (guard reads DB/config cache with short TTL). No relogin required (these are feature switches, not permission grants — C-21's relogin rule does not apply).
- **EN-4:** Core (CRM+cash billing) cannot be disabled — it is the product's floor.
- **EN-5:** Disabling a module that has data NEVER deletes data; screens become read-only/hidden and re-enable restores everything.

## 3. Resource Limits (per-tenant numbers)

| Limit key | Counts | Warning | Hard block at |
|---|---|---|---|
| `max_subscribers` | Active subscribers (C-12 billable definition preview) | 80% / 90% | creation beyond cap |
| `max_partners` | Partners in hierarchy | 80% / 90% | partner creation |
| `max_branches` | Branches | 80% / 90% | branch creation |
| `max_staff` | Staff users (memberships) | 80% / 90% | invitation |
| `max_nas_devices` | NAS registrations | 80% / 90% | NAS registration |
| `storage_gb` | Uploaded file bytes | 80% / 90% | upload acceptance |

Rules:
- **LIM-1:** Hard blocks apply **at creation/registration time only** — never destructive mid-operation. Message names the limit in plain words and points to the vendor ("Contact your platform provider to raise the limit").
- **LIM-2:** Warnings (80/90%) appear in the relevant screens AND on the tenant's Plan & Limits page.
- **LIM-3:** Limit changes take effect immediately (same guard cache as EN-3). Raising a limit needs no ISP action; lowering below current usage blocks only NEW creations (existing records untouched).
- **LIM-4:** Counters are derived from live counts (indexed queries), not stored balances — same principle as money (journals, not balances).
- **LIM-5:** Default limits for a new tenant: generous dev defaults (e.g., 500 subscribers / 25 partners / 10 branches / 25 staff / 10 NAS / 5 GB) — you adjust per contract. Values are vendor-side data, visible to the ISP read-only.

## 4. Tenant Lifecycle Actions (platform)

- **Rename** (legal/trading name) — audited with old/new values.
- **Suspend** — blocks new logins and workspace activity; existing broadband service is NOT touched (C-22/§9.2 spirit: suspend is a commercial state); data preserved; reason mandatory; event `tenant.suspended`.
- **Re-activate** — event `tenant.activated`; audit.
- Workspace entry ("Enter workspace") remains the ONLY path to tenant data, with reason + audit (unchanged).

## 5. Platform UI — Tenant Detail View

Tenant list row → detail page with tabs:

1. **Overview** — name/slug, status, owner, counts (branches/staff/subscribers), created date
2. **Entitlements** — module switch grid (EN-1…EN-5), each change requires reason, shows last-changed-by
3. **Limits** — editable number fields (LIM-5 defaults), usage vs limit bars (LIM-2), change audited
4. **Actions** — rename, suspend/activate (reason box), Enter workspace
5. **Audit** — tenant-scoped platform audit stream

## 6. ISP-Side Mirror — "Plan & Limits" page (read-only)

- Enabled modules; usage vs each limit with warning colors at 80/90%
- Vendor contact line ("To raise a limit, contact your platform provider")
- No edit controls (vendor-side data)

## 7. Events & Audit

`tenant.suspended`, `tenant.activated`, `entitlement.changed` (module, old→new, actor, reason), `limit.changed` (key, old→new). All through the Phase-1 audit pipeline (transactional for suspend/activate; redacted payloads).

## 8. API Surface (platform scope, all audited)

```text
GET    /platform/tenants/:id                     # detail + usage counters
PATCH  /platform/tenants/:id                     # rename
POST   /platform/tenants/:id/suspend|activate    # reason required
GET/PUT /platform/tenants/:id/entitlements       # module map
GET/PUT /platform/tenants/:id/limits             # limit map
GET    /platform/tenants/:id/audit
# ISP side (read-only, any authenticated member):
GET    /tenant/plan                              # Plan & Limits view
```

## 9. Acceptance Tests

| ID | Given/When/Then |
|---|---|
| T-ENT-1 | Partner module disabled → reseller API returns explicit "module not enabled for this workspace"; sidebar hides entry; re-enable restores data untouched |
| T-ENT-2 | Core module cannot be toggled off (API rejects) |
| T-LIM-1 | 500-subscriber cap → subscriber #501 creation blocked with plain message; #500 still works; warnings fired at 400/450 |
| T-LIM-2 | Limit lowered below usage → no effect on existing records; next creation blocked |
| T-LC-1 | Suspend → staff login denied, tenant data intact, `tenant.suspended` audited; activate → access restored |
| T-LC-2 | Rename → audit shows old→new; all references update without data migration |
| T-MIR-1 | ISP owner sees Plan & Limits read-only; usage matches platform view exactly |

## 10. Implementation Checklist

- ⬜ `tenant_limits` table (key, value, updated-by, reason, audit) + `feature_entitlements` wiring (verify existing schema first)
- ⬜ Entitlements/limits guard service (single choke point; short-TTL cache; immediate effect)
- ⬜ Creation-time limit checks: subscriber, partner, branch, staff-invite, NAS, upload paths
- ⬜ Platform API endpoints (§8) + platform UI tenant detail view (§5)
- ⬜ ISP-side Plan & Limits page (§6)
- ⬜ Events + audit wiring (§7)
- ⬜ Tests T-ENT-1/2, T-LIM-1/2, T-LC-1/2, T-MIR-1
- ⬜ Later (C-03 phase 2/3): measurement snapshots → subscriber-band billing reads the same counters. NOT in this feature.

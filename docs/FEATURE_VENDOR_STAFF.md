# FEATURE — Vendor Staff Accounts (Platform-Side Users with Scoped Roles)

**Status:** Specified 2026-12-30 · ⬜ to build · **Decision C-28**
**Builds on:** C-21 (same RBAC engine, platform ceiling), §8.4 (impersonation), C-26 (support TTL)

---

## Rules

1. **VS-1:** Vendor users live **outside all tenants** (`tenant_id NULL`, like the Platform Owner) — they are SaaS-company staff, never ISP staff. Created via the existing invitation flow; MFA required.
2. **VS-2:** Vendor role templates (editable, same registry as tenant RBAC):

| Template | Can |
|---|---|
| **Vendor Super Owner** | Everything (equivalent to Platform Owner) |
| **Vendor Support** | Enter workspace (TTL-limited, C-26) + tenant detail read + suspend/activate with reason; NO entitlement/limit edits |
| **Vendor Billing** | Vendor billing world (measurement, invoices to ISPs, payments) — NO workspace entry at all |
| **Vendor Read-only** | Platform audit + health + tenant list, nothing else |

3. **VS-3:** Same mechanics as tenant RBAC: effective = granted ∩ parent_effective (parent = Platform Owner); **loss = instant, gain = relogin** (C-21); ceiling = platform scope.
4. **VS-4:** Every vendor action is audited identically; support sessions carry the vendor-actor identity ("entered workspace as VendorSupport:ali").
5. **VS-5:** Offboarding = disable access + revoke sessions; historical attribution preserved (§9.4). No deletion.
6. **VS-6:** Vendor staff count toward nothing tenant-side; they never appear in any ISP's user lists.

## Acceptance tests

| ID | Given/When/Then |
|---|---|
| T-VS-1 | Vendor Support enters workspace for 1 h → can read + act inside, cannot edit entitlements/limits; session expires per C-26 |
| T-VS-2 | Vendor Billing opens tenant detail → 403 on workspace entry; can record an ISP's vendor payment |
| T-VS-3 | Permission revoked from vendor role → member denied on next request without relogin; grant → requires relogin (C-21) |
| T-VS-4 | Vendor staff actions appear in platform audit with vendor identity, never as "Platform Owner" |

## Build checklist

- ⬜ Vendor-user membership type (platform-scope) in existing users/memberships model
- ⬜ 4 vendor role templates seeded; invitation flow reuse; MFA enforced
- ⬜ Platform-route guard: vendor permission checks (separate from tenant permission checks)
- ⬜ Audit actor display for vendor identities; T-VS-1…4 tests
- ⬜ Depends-on note: Vendor Billing role becomes fully useful when FEATURE_VENDOR_BILLING.md ships

# FEATURE — Onboarding Plan Presets (Basic / Standard / Premium + copy-config)

**Status:** Specified 2026-12-30 · ⬜ to build · **Decision C-27**
**Builds on:** C-25 (entitlements + limits), C-03 (vendor packaging step 1)

---

## Rules

1. **PRE-1:** A **preset** is a named, vendor-owned bundle: `entitlements map + limits map`. Vendor can CRUD presets; changes are audited; applying a preset never touches ISP data.
2. **PRE-2:** Three seeded presets (vendor-editable afterwards):

| | Basic | Standard | Premium |
|---|---|---|---|
| Modules | Core + Network | + Partner | + FTTH + Enterprise |
| Subscribers | 500 | 5,000 | 20,000 |
| Partners | 0 | 50 | 500 |
| Branches | 3 | 10 | 50 |
| Staff | 5 | 25 | 100 |
| NAS | 5 | 25 | 100 |
| Storage | 5 GB | 25 GB | 100 GB |

3. **PRE-3:** At ISP creation, a preset is selected (default **Standard**). Its entitlements + limits are applied **in the same creation transaction**; everything stays editable per-tenant afterwards (C-25).
4. **PRE-4:** **Copy config from tenant X**: copies only entitlements + limits (never data, users, secrets, or financials) with a confirmation diff preview.
5. **PRE-5:** Changing a preset does NOT retroactively change tenants already created from it (presets are stamps, not live links) — per-tenant values rule after creation.
6. **PRE-6:** Preset usage shown on the tenant Overview ("Created from: Standard — modified 2027-01-05").

## Acceptance tests

| ID | Given/When/Then |
|---|---|
| T-PRESET-1 | Create ISP with Basic → entitlements + limits exactly match the preset in one transaction; Plan & Limits page reflects it |
| T-PRESET-2 | Copy-config from tenant X → entitlements/limits copied; zero subscribers/users/secrets copied; diff preview shown before confirm |
| T-PRESET-3 | Edit Basic preset → existing Basic tenants unchanged; next creation uses new values |

## Build checklist

- ⬜ `platform_presets` storage (vendor-side, audited) + CRUD API + screens
- ⬜ Preset selector on Create-ISP modal + copy-config option with diff preview
- ⬜ Apply-in-transaction wiring; T-PRESET-1/2/3 tests

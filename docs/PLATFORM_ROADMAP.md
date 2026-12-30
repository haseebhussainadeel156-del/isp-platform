# Platform Owner — Roadmap (Parked Features)

**Status:** Parked 2026-12-30 · get a decision ID + full spec when pulled forward
**In active specs instead:** #1 Vendor billing world · #2 Onboarding presets · #3 Support-session TTL · #4 Vendor staff (see FEATURE_*.md)

| # | Feature | Purpose | Trigger to build | Key constraints |
|---|---|---|---|---|
| 5 | **License manager** | Generate Ed25519-signed license keys (embedded entitlements + expiry) for self-hosted customers; revocation; status page | Before the first self-hosted sale (Phase 7 territory) | License expiry must never disconnect broadband or block data export (§5.4); offline grace behavior defined in spec |
| 6 | **Tenant offboarding** | Full data export for a leaving ISP → archive → approved anonymization, preserving statutory financial records | First customer churn | §27.4 privacy rules; posted financials retained per jurisdiction; audit everything |
| 7 | **Platform announcements** | Broadcast notices to all ISP owners (maintenance, releases) | Vendor convenience | Distinct from tenant-internal notices; delivery via existing notification pipeline |
| 8 | **Cross-tenant analytics** | Module usage stats, per-tenant growth, storage trends | Vendor decision data | Vanity-metric risk (§1.2) — every chart must be actionable; aggregation only, no tenant drill-down from here |
| 9 | **Trial tenants** | Time-boxed trial workspaces → convert or suspend | Sales tool | Reuses C-25 entitlements/limits + suspension; auto-expiry job; clear conversion path |
| 10 | **Migration console** | Trigger/monitor Zal Pro (WS-MIG) migrations per tenant from the panel | Phase 7 (migration phase) | Migration runbooks §32; rehearsal acceptance before any live run |

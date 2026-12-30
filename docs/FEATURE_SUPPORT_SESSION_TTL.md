# FEATURE — Support-Session Time Limit (Enter Workspace TTL)

**Status:** Specified 2026-12-30 · ⬜ to build · **Decision C-26**
**Closes:** Master plan §4.3-7 MUST — "Platform support access MUST be time-limited, purpose-recorded, and audited." Today "Enter workspace" has no expiry.

---

## Rules

1. **TTL-1:** Entering a workspace requires a duration: **15 min / 1 h / 4 h / 8 h / 24 h** (max). Default 1 h. Reason stays mandatory (existing flow).
2. **TTL-2:** The support context carries an expiry claim. The guard validates it on **every request** — expiry ⇒ next request denied + redirected to the platform panel. No silent extension; re-entering requires a new reason + duration (fresh audit event).
3. **TTL-3:** UI shows a persistent countdown banner during the session ("Support session: 43 min left — tenant X").
4. **TTL-4:** Session start **and** end (natural or forced expiry) are audited; all in-session actions keep their existing per-action audit.
5. **TTL-5:** Background jobs triggered during a support session are NOT killed by expiry — they carry the original actor + correlation IDs (master plan §8.5: background actions preserve initiating actor).
6. **TTL-6:** Only the Platform Owner (and later vendor Support role, C-28) can create support sessions; vendor staff need the `platform.support.impersonate` permission.

## Acceptance tests

| ID | Given/When/Then |
|---|---|
| T-TTL-1 | Session expires between requests → next request 403 + redirect to platform panel; re-entry requires new reason |
| T-TTL-2 | Banner shows remaining time; expiry mid-page → banner switches to "expired", actions blocked |
| T-TTL-3 | Audit shows start (duration, reason) and end events; a job queued during the session still runs and cites the vendor actor |

## Build checklist

- ⬜ Duration picker on the Enter-workspace modal (default 1 h, max 24 h)
- ⬜ Expiry claim in support context + guard enforcement
- ⬜ Countdown banner component (AppShell)
- ⬜ Session end audit event + T-TTL-1/2/3 tests

# Unified ISP Operations Platform
## Master Implementation Plan and Product Specification

**Document status:** v0.3.1 — planning phase complete, pending owner approval  
**Version:** 0.3.1  
**Date:** 2026-12-27  
**Working product name:** ISP Platform (final name pending)  
**Primary references:** Zal Pro and Zal Ultra public documentation; supplied CRM development plan v3.1 (F: drive) as operational requirements source.

**Companion artifacts (binding together with this document):**

1. `DECISIONS_REGISTER.md` — all confirmed decisions (C-01…C-22) and open decisions with owners.
2. `ADDENDUM_A_WHOLESALE_TRUST_ARREARS.md` — corrected prepaid wholesale, wallet, trust-activation, and arrears specification (WS- IDs).
3. `LAUNCH_SCOPE_AND_SOLO_DELIVERY_PLAN.md` — launch scope lock, solo-delivery strategy, milestone baseline, traceability method.
4. `PLANNING_STRESS_TEST_REPORT.md` — adversarial review that produced v0.3.0.

---

## Document Control

### Purpose

This document is the master plan for designing, implementing, testing, deploying, migrating to, and operating an original ISP operations platform with functional coverage of Zal Pro and Zal Ultra and substantial improvements in accounting, reliability, usability, security, observability, and maintainability.

It is both:

1. A **product specification** describing what must be built.
2. An **engineering plan** describing how it will be built and verified.
3. A **delivery plan** describing phases, dependencies, responsibilities, and release gates.
4. A **discovery instrument** recording assumptions and decisions that require stakeholder confirmation.

### Requirement language

- **MUST**: required for the stated release; not optional.
- **SHOULD**: strongly recommended unless a documented reason exists.
- **MAY**: optional or enabled by configuration.
- **Proposed**: a default awaiting stakeholder approval.
- **TBD**: cannot be finalized without business or technical input.

### Important limitation

No static plan can truthfully claim to capture every undocumented behavior of two external products before their screens and workflows have been reviewed. This document therefore provides a detailed baseline and a controlled discovery process. Stakeholder screenshots and explanations will be converted into requirement IDs, acceptance scenarios, and traceability-matrix rows before the relevant module is implemented. Missing or changed requirements will be added through the change-control process in Section 38.

### Intellectual-property boundary

The implementation MUST use original source code, database design, text, visual components, icons, and other assets. Public documentation and authorized demonstrations MAY be used to understand business capabilities. Proprietary source code, unauthorized credentials, protected artwork, and copied branding MUST NOT be used.

### Confirmed stakeholder decisions — v0.2.0

1. The financial specification MUST cover both the software vendor's commercial model and each ISP's operational/accounting model.
2. The product MUST target both cloud SaaS and self-hosted deployment from one shared codebase.
3. Commercial packaging MAY be introduced incrementally: subscription, subscriber-band, module, and support pricing need not all be enabled in the first operational release. The underlying entitlement and measurement design MUST NOT block their later addition.
4. Both wholesale and commission partner models MUST be supported. An authorized user selects the model per partner agreement; the platform MUST NOT apply both to the same transaction unless a separately reviewed hybrid rule explicitly permits it.
5. The business backend MUST use TypeScript/NestJS. Rust MUST be used for network agents and network services where concurrency, throughput, resource use, or memory safety provide a clear benefit. Billing, wallets, commissions, and the financial ledger remain owned by the TypeScript business backend.
6. The platform MUST provide comprehensive, tamper-resistant audit logging for every meaningful user, administrator, API, integration, scheduler, worker, and network-agent action, including denied and failed attempts. Secrets and unnecessary personal data MUST NOT be logged.

**v0.3.0 amendments:** decision 5 is amended by C-11 — TypeScript-only at launch; Rust is permitted later only if Phase 4 benchmarks (5k–20k subscribers) prove a specific workload requires it. Launch audit scope follows LAUNCH_SCOPE_AND_SOLO_DELIVERY_PLAN.md §1 (transactional money/security audit first; hash-chained manifests and WORM archival deferred to Phase 7). Financial behavior conflicts are resolved in favor of ADDENDUM_A_WHOLESALE_TRUST_ARREARS.md.

### Revision history

| Version | Date | Change |
|---|---|---|
| 0.1.0 | 2026-12-10 | Initial product, engineering, delivery, and operations baseline |
| 0.2.0 | 2026-12-10 | Confirmed dual financial models, SaaS/self-hosted delivery, selectable partner models, TypeScript/Rust split, and comprehensive audit requirements |
| 0.3.0 | 2026-12-20 | Planning-phase stress test executed; decisions C-07…C-14 confirmed (jurisdiction-agnostic core, cash-only launch payments, MikroTik+OLT lab hardware, Zal Pro migration source, Rust deferred, 5k–20k scale, public-docs traceability, solo delivery); Addendum A (wholesale/trust/arrears, corrected semantics) added; launch scope locked; milestone baseline and solo-delivery strategy added; §38.5 screenshot checklist retired |
| 0.3.1 | 2026-12-27 | Decision C-22 confirmed: **no Docker/containers anywhere** — all processes run natively (systemd on servers); **automated testing (CI) and all deployment targets are Linux-only** (Ubuntu LTS); local interactive development may use native Windows builds, but CI, staging, production, and self-hosted installs are Linux-only. §5.2, §25.1, §27.5, §31.1, §31.2 amended accordingly. Subtask breakdowns (PHASE_1/2/3_SUBTASKS.md) are the binding day-to-day plans |
| 0.3.0 | 2026-12-20 | Planning-phase stress test executed; decisions C-07…C-14 confirmed (jurisdiction-agnostic core, cash-only launch payments, MikroTik+OLT lab hardware, Zal Pro migration source, Rust deferred, 5k–20k scale, public-docs traceability, solo delivery); Addendum A (wholesale/trust/arrears, corrected semantics) added; launch scope locked; milestone baseline and solo-delivery strategy added; §38.5 screenshot checklist retired |

---

## Table of Contents

1. Executive summary
2. Product vision, objectives, and non-goals
3. Scope and feature-parity method
4. Personas and organizational model
5. Product editions and deployment models
6. Cross-platform business rules
7. Information architecture and user experience
8. Identity, authentication, authorization, and auditing
9. Organization, branch, staff, and partner management
10. Subscriber CRM and service lifecycle
11. Service catalog, packages, policies, and pricing
12. Subscriptions, billing, invoicing, and dunning
13. Payments, gateways, refunds, and reconciliation
14. Double-entry accounting and financial management
15. Reseller economics, wallets, commissions, and settlements
16. RADIUS, NAS, IPAM, and router integration
17. FTTH, OLT, ONU, topology, and outage management
18. Inventory, procurement, and field service
19. Support tickets, SLA, and customer communications
20. Subscriber, reseller, staff, and captive portals
21. Reports, dashboards, analytics, and exports
22. Documents, notices, localization, and configuration
23. Public API, webhooks, and third-party integrations
24. Data architecture and entity catalog
25. Backend architecture and background processing
26. Frontend architecture and design system
27. Security, privacy, and compliance
28. Performance, availability, backup, and disaster recovery
29. Observability and system administration
30. Testing and quality-assurance strategy
31. Environments, CI/CD, and release engineering
32. Data migration and cutover
33. Implementation phases and delivery gates
34. Team structure, estimation, and change control
35. Training, documentation, support, and operations handover
36. Risk register and mitigations
37. Global definition of done and release acceptance
38. Decisions, open questions, and discovery checklist
39. Appendices: state machines, events, jobs, permissions, and glossary

---

# Part I — Product and Business Specification

## 1. Executive Summary

### 1.1 Recommended product strategy

Build **one modular platform**, not separate Pro and Ultra codebases. A small ISP should be able to enable only CRM, billing, and MikroTik integration, while a larger operator can enable multi-ISP management, reseller hierarchies, advanced accounting, FTTH, multiple network vendors, and APIs.

The platform MUST be tenant-aware from the first schema and first API endpoint. Retrofitting tenant isolation after billing and networking have been built would create unacceptable security and data-integrity risk.

The first architecture SHOULD be a modular monolith with independently running web, API, worker, scheduler, and FreeRADIUS processes. It MUST NOT begin with a large microservice estate. Module boundaries and asynchronous events should preserve a future extraction path without imposing distributed-system complexity on the first release.

### 1.2 Primary differentiators

The product will improve on the reference baseline through:

- A true double-entry ledger and reconcilable wallets.
- Immutable financial history with explicit reversals and credit notes.
- Desired-state versus observed-state network reconciliation.
- Idempotent payment, billing, provisioning, and notification operations.
- Subscriber, service, connection, invoice, and payment states modeled independently.
- Fast global search, saved views, consistent bulk actions, and safe previews.
- Strong tenant isolation, scoped permissions, MFA, and comprehensive auditing.
- Clear operational dashboards and actionable alerts rather than vanity metrics.
- OpenAPI-documented APIs, scoped tokens, and signed outgoing webhooks.
- Responsive, accessible, original UI with consistent desktop and mobile workflows.
- Automated tests for financial invariants, tenant isolation, and network failure recovery.
- Explicit capacity, recovery, and retention targets verified by tests.

### 1.3 Recommended first operational release

The first operational release MUST include the foundation, organization, subscriber CRM, packages, subscriptions, invoices, payments, essential ledger, reseller basics, FreeRADIUS, initial MikroTik support, automated suspension/reconnection, core notifications, and basic customer self-service.

FTTH, advanced accounting, complex commissions, multiple router vendors, elaborate analytics, and additional gateways SHOULD follow in controlled increments unless discovery establishes that one is essential for launch.

## 2. Product Vision, Objectives, and Non-Goals

### 2.1 Vision

Provide an ISP with a trustworthy system of record for customers, services, money, partner relationships, and network access, while automating repetitive work without hiding failures or altering history.

### 2.2 Business objectives

| Objective | Measurable result to finalize during discovery |
|---|---|
| Reduce manual billing work | Percentage of recurring invoices generated without manual intervention |
| Improve collections | Collection rate, overdue balance, and days sales outstanding |
| Reduce activation time | Median minutes from confirmed sale/payment to working service |
| Reduce support effort | Tickets per 1,000 subscribers and median resolution time |
| Improve financial trust | Ledger imbalance count MUST remain zero; unreconciled payments trend downward |
| Improve network reliability | Provisioning success rate and mean time to repair failed jobs |
| Support growth | Agreed subscriber, session, tenant, and accounting-throughput benchmarks |
| Enable partners | Reseller activation volume, collection volume, and settlement accuracy |

### 2.3 Product principles

1. **Money and network access are related but not the same transaction.** A database commit cannot be assumed to mean a router accepted a command.
2. **History is never rewritten silently.** Corrections use explicit, attributable compensating records.
3. **Every automated action is observable.** Users can see what ran, why, when, and what happened.
4. **Tenant and scope checks occur server-side.** Hiding UI controls is not authorization.
5. **Sensible defaults before advanced flexibility.** Common ISP workflows must be simple.
6. **External providers are unreliable.** Gateways, SMS providers, routers, and OLTs require retries, timeouts, and reconciliation.
7. **Configuration is versioned where it affects invoices or network access.** Historical records retain the values used at the time.
8. **No false real-time claims.** Data freshness must be shown where status is eventually consistent.

### 2.4 Initial non-goals

Unless separately approved, the first release is not:

- A replacement for a full telecom OSS/BSS suite covering every possible service.
- A custom router operating system or a RADIUS server written from scratch.
- A general-purpose ecommerce platform.
- A full replacement for specialized HR payroll software.
- A universal network-monitoring platform duplicating every feature of mature NMS products.
- A blockchain or cryptocurrency wallet.
- A pixel-for-pixel copy of proprietary interfaces.

Optional attendance and staff-performance features MAY be included as lightweight HRM, but payroll, taxation of salaries, and labor-law localization require separate scope.

## 3. Scope and Feature-Parity Method

### 3.1 Baseline capability catalog

The discovery baseline includes:

- Multi-ISP and multi-branch management.
- Areas, area groups, departments, custom roles, and granular permissions.
- Staff, resellers, sub-resellers, and retailers with scoped portals.
- Subscriber creation, import/export, activation, renewal, migration, bulk updates, documents, logs, and service control.
- Prepaid/postpaid packages, quotas, fixed expiry, bandwidth policies, dynamic allocation, taxes, and fees.
- Invoices, receipts, payments, ledgers, cash flow, expenses, due/profit/sales reports, and reversals.
- Partner balances, assigned prices, commissions, top-ups, and settlements.
- FreeRADIUS AAA, PPPoE, Hotspot, NAS groups, IP pools, CoA, sessions, and vendor attributes.
- MikroTik API operations and later Cisco/Juniper/generic RADIUS support.
- IPv4/IPv6 configuration, static addressing, and prefix delegation.
- OLT/ONU inventory, mapping, diagnostics, and FTTH topology.
- Inventory items, categories, suppliers, storage, and equipment assignment.
- Tickets, notes, notices, documents, SMS, email, and payment gateways.
- Subscriber and user portals, captive portal, self-registration, vouchers, and prepaid cards.
- Activity, authentication, session, CoA, import, activation, and integration logs.
- Localization, branding, configuration, APIs, backup, and restore.

### 3.2 Feature matrix required before implementation

Each reference feature MUST receive a row with these fields:

| Field | Meaning |
|---|---|
| Requirement ID | Stable identifier such as `SUB-ACT-001` |
| Source | Pro screenshot, Ultra screenshot, public documentation, or stakeholder rule |
| Module and screen | Where the capability appears |
| Description | Behavior in business language |
| Actors | Who can perform or view it |
| Preconditions | Required state and configuration |
| Inputs | Fields, filters, files, and defaults |
| Main flow | Ordered successful steps |
| Alternate flows | Validation failures, partial success, retry, cancellation |
| Data created/changed | Entities and audit records |
| Permissions | Required action and scope |
| Acceptance scenarios | Observable Given/When/Then criteria |
| Disposition | Parity, improved, deferred, rejected, or undecided |
| Release | Target phase and release |
| Verification | Unit, integration, E2E, lab, migration, or manual UAT |

### 3.3 Priority rules

- **P0:** legal, financial, security, tenant-isolation, or core service-access requirement.
- **P1:** required for normal daily ISP operations.
- **P2:** important operational efficiency or advanced business capability.
- **P3:** cosmetic, rarely used, or optional enhancement.

A P0 defect blocks release. A P1 defect blocks the affected module unless a written workaround and acceptance exist. P2/P3 deferrals MUST be recorded in release notes.

## 4. Personas and Organizational Model

### 4.1 Personas

| Persona | Primary needs | Default restrictions |
|---|---|---|
| Platform operator | Manage tenants, global templates, health, licensing, support | No routine access to tenant secrets or customer documents |
| ISP owner/superadmin | Full control of one ISP | Cannot access other ISPs |
| Branch manager | Run assigned branches | No unrelated branch data |
| Finance manager | Invoices, payments, ledger, reconciliation, close | No router commands unless separately granted |
| Cashier | Collect and receipt payments | Cannot reverse posted entries or change packages by default |
| Sales agent | Register and activate permitted subscribers | Limited pricing and network access |
| Reseller | Manage owned customers, wallet, pricing, collections | Only owned descendant hierarchy and assigned packages |
| Sub-reseller/retailer | Sell within assigned scope | No parent configuration or unrelated customers |
| Network administrator | NAS, policies, sessions, provisioning, diagnostics | No financial-period close or payment reversal by default |
| FTTH engineer | OLT/ONU, topology, diagnostics | No unrelated customer financial data |
| Support agent | Subscriber context and tickets | No unneeded credentials or accounting changes |
| Field technician | Assigned installations and work orders | Only assigned tasks and necessary customer contact details |
| Subscriber | Own services, usage, invoices, payments, tickets | Own account only |
| Auditor | Read-only financial and activity history | No operational changes |
| Integration client | Explicit API operations | Token scopes, tenant scope, IP/rate restrictions |

### 4.2 Organization hierarchy

```text
Platform
└── ISP tenant
    ├── Legal and billing configuration
    ├── Branches
    │   ├── Areas / area groups
    │   ├── Staff and scoped roles
    │   ├── NAS / POP / OLT infrastructure
    │   └── Subscribers and services
    ├── Partner hierarchy
    │   └── Reseller
    │       └── Sub-reseller
    │           └── Retailer
    └── Financial books, wallets, products, and settings
```

### 4.3 Tenancy rules

1. Every tenant-owned row MUST have a non-null `tenant_id` unless it is proven to be global.
2. Branch-scoped rows MUST also have `branch_id` where applicable.
3. A user MAY have memberships in multiple tenants, but every request MUST resolve to exactly one active tenant context.
4. The active tenant MUST come from validated membership, never from an unchecked request header or form value.
5. Parent-child partner relationships MUST be tenant-local and acyclic.
6. Moving a subscriber, partner, package, or service across tenants is a controlled migration, not a normal edit.
7. Platform support access MUST be time-limited, purpose-recorded, and audited.
8. Database row-level security SHOULD provide defense in depth; application authorization remains mandatory.

## 5. Product Editions and Deployment Models

### 5.1 Capability editions

Editions SHOULD be module entitlements, not divergent code branches:

- **Core:** CRM, packages, billing, payments, basic accounting, tickets, notifications.
- **Network:** RADIUS, NAS, policies, IPAM, MikroTik, automated service control.
- **Partner:** reseller hierarchy, wallets, wholesale prices, commissions, settlements.
- **FTTH:** OLT/ONU, topology, equipment, diagnostics, field work.
- **Enterprise:** multi-ISP operation, advanced finance, API access, custom branding, advanced reports.
- **Optional modules:** vouchers, prepaid cards, inventory, captive portal, attendance.

Licensing MUST NOT silently disable scheduled safety jobs or prevent export of a customer's own data after expiry.

### 5.2 Deployment profiles

**Self-hosted single site (Linux-only)**

- Supported installer script targeting Ubuntu LTS (22.04/24.04); no Docker or container runtime is used or required.
- Native services under systemd: API, web, workers, scheduler, PostgreSQL, Redis, FreeRADIUS, reverse proxy (Nginx), and object storage (S3-compatible or local filesystem).
- Automated configuration validation and backup setup.
- Suitable for a single ISP with local network access.

**Cloud SaaS**

- Shared application infrastructure with strict tenant isolation.
- Managed PostgreSQL/object storage preferred where available.
- NAS devices reach RADIUS over a secure supported network path.
- Private router/OLT access uses an outbound on-premises connector when required.

**Hybrid**

- Cloud control plane and local network edge components.
- Edge credential handling, buffered operation, version compatibility, and reconnect behavior require a separate approved design.
- Local survivability MUST be defined: cloud loss MUST NOT unexpectedly disable all existing broadband sessions.

### 5.3 Configuration parity

All deployment profiles MUST run the same application release and migrations. Installation-specific behavior belongs in configuration and adapters, not forks.

### 5.4 Software-vendor commercial model

The vendor business model includes recurring SaaS subscriptions, self-hosted licenses, one-time onboarding/migration/custom integration services, optional premium support, and transparent third-party usage charges. One-time service revenue MUST NOT be counted as monthly recurring revenue.

The target subscription formula is:

```text
recurring_price = base_platform_fee
                + active_subscriber_band_fee
                + enabled_optional_module_fees
                + selected_recurring_support_fee
```

Implementation is incremental:

1. **Initial:** manually managed tenant entitlements, module switches, subscription status, and audit history; no automated vendor billing dependency.
2. **Next:** subscriber-band definitions, billable-subscriber measurement snapshots, plan assignment, and upgrade/downgrade workflows.
3. **Later:** vendor subscription invoices, payment collection, proration, dunning, reseller/referral arrangements, and automated renewal through a separate vendor-billing boundary.

A proposed billable subscriber is a unique subscriber with at least one active, grace, or suspended service in the measurement period; test, terminated, and archived subscribers are excluded. The measurement method—invoice-date, monthly peak, or average daily count—remains a commercial decision and MUST be visible to the customer. Multiple services for one subscriber count once for vendor pricing even though the ISP may bill those services separately.

The platform SHOULD NOT charge per RADIUS request, invoice, router operation, staff login, or ordinary API request. Payment revenue sharing is not the default. SMS, email, maps, and similar consumption SHOULD be paid directly by the ISP or passed through transparently.

Self-hosted licenses include entitlement, expiry warning, support/update status, installation ID, and offline grace behavior. License expiry MUST NOT unexpectedly disconnect broadband subscribers, delete data, block data export, or disable safety/recovery jobs. Administrative restriction after expiry requires a separately approved policy.

Vendor metrics SHOULD include MRR, ARR, new/expansion/contraction/churned MRR, net and gross revenue retention, CAC, CAC payback, gross margin, support cost per ISP, infrastructure cost per billable subscriber, and annual/monthly plan distribution. RADIUS storage, support effort, backups, and onboarding MUST be included in unit-economics analysis.

## 6. Cross-Platform Business Rules

### 6.1 Independent state dimensions

Never collapse all subscriber behavior into one status field.

- **Subscriber account:** draft, registered, active, disabled, terminated, archived.
- **Service:** pending, provisioning, active, grace, suspended, expired, terminated, failed.
- **Connection:** online, offline, unknown, stale.
- **Invoice:** draft, issued, partially paid, paid, overdue, credited, void.
- **Payment:** initiated, pending, authorized, succeeded, failed, cancelled, refunded, partially refunded, chargeback.
- **Provisioning job:** queued, running, succeeded, retrying, failed, cancelled, dead-lettered.

Connection state is observed telemetry and MUST NOT overwrite account or billing state.

### 6.2 Time rules

- Store instants as UTC using timezone-aware database types.
- Store tenant timezone and IANA timezone identifier for scheduling and presentation.
- Billing anchors use tenant-local dates and explicitly defined month-end behavior.
- Invoice and service periods SHOULD use half-open intervals `[start, end)` to prevent overlap.
- Every schedule MUST define daylight-saving behavior.
- Historical records retain the timezone and local representation used when issued.

### 6.3 Money rules

- Store monetary amounts as signed 64-bit integer minor units.
- Never use binary floating point for money.
- Store currency code and scale; calculations require a defined rounding mode.
- Percentage tax/discount order MUST be deterministic and documented on the invoice.
- Negative amounts are not used to improvise reversals; journal debit/credit semantics apply.
- Cross-currency operations require exchange-rate source, rate, date, and base-currency amounts.

### 6.4 Identifier and numbering rules

- Internal IDs SHOULD use UUIDv7 or an equivalent sortable globally unique identifier.
- Public references MAY be human-readable but MUST NOT reveal sequential customer volume.
- Invoice, receipt, credit-note, and settlement numbers are separate tenant-scoped sequences.
- Fiscal-year or branch prefixes MUST have an atomic uniqueness strategy.
- Usernames are normalized for uniqueness according to tenant policy; original presentation is retained.

### 6.5 Deletion and retention

- Posted journals, issued fiscal documents, audit records, and payment-provider records MUST NOT be hard-deleted through normal application operations.
- Draft records MAY be deleted under permission if no dependent posted record exists.
- Subscriber termination is not deletion.
- Personal-data erasure requests use an approved anonymization workflow that preserves legally required financial records.
- Soft deletion MUST NOT be used indiscriminately on high-volume telemetry.

## 7. Information Architecture and User Experience

### 7.1 Global layout

The administration application SHOULD contain:

- Collapsible primary navigation grouped by daily workflow.
- ISP/branch context switcher showing the exact active scope.
- Global search for subscribers, services, invoices, payments, partners, tickets, NAS, OLT, and ONU.
- Quick-create menu with permission-aware actions.
- Job/notification center showing failed imports, payments, provisioning, and reports.
- Breadcrumbs and consistent page titles.
- User menu for profile, MFA, sessions, appearance, language, and sign-out.
- Environment badge outside production.

### 7.2 Proposed administration sitemap

```text
Dashboard
Subscribers
  All / Registered / Online / Offline / Expiring / Expired / Grace / Disabled
  Import / Export / Bulk actions
  Subscriber 360: Overview, Services, Billing, Ledger, Usage, Network,
                  OLT/ONU, Tickets, Documents, Notes, Activity
Packages
  Service packages / Price assignments / Policies / Allocations / Taxes and fees
Billing & Finance
  Subscriptions / Invoices / Payments / Receipts / Credit notes
  Wallets / Settlements / Expenses / Supplier bills / Reconciliation
  Chart of accounts / Journals / Financial periods / Financial reports
Partners
  Resellers / Sub-resellers / Retailers / Commissions / Package assignments
Network
  Sessions / NAS / NAS groups / IP pools / Policies / Routers / Provisioning jobs
FTTH
  OLT / ONU / PON topology / Maps / Diagnostics / Outages
Inventory & Field
  Items / Stock / Serials / Suppliers / Purchases / Work orders
Support
  Tickets / Categories / SLA / Departments / Customer communications
Reports
  Subscriber / Financial / Partner / Network / Support / Scheduled reports
Communication
  SMS / Email / Templates / Notices / Delivery logs
Administration
  ISPs / Branches / Areas / Users / Roles / API clients / Webhooks
  Integrations / Branding / Localization / Settings / Audit / System health
```

### 7.3 Subscriber list requirements

- Server-side pagination, filtering, sorting, and column selection.
- Saved personal and shared views with explicit scope.
- Search by name, username, phone, email, customer ID, IP, MAC, ONU serial, invoice, and address as permitted.
- Filters for branch, area, owner, package, service type, account/service/connection state, expiry range, balance, due range, and creation date.
- Clear indication of filters and total selected records.
- Selection MUST distinguish current page from all matching records.
- Bulk actions require a preview, affected count, validation summary, confirmation, and asynchronous progress report.
- Exports run asynchronously above a configurable row threshold and expire after a defined period.

### 7.4 Forms and destructive actions

- Group forms into identity, contact, address, commercial, service, and network sections.
- Show inline validation plus a summary for long forms.
- Preserve valid user input after server validation errors.
- Dirty-form navigation requires confirmation.
- Dangerous actions use specific confirmation text and reason fields where appropriate.
- Permission-denied controls are hidden or disabled consistently, but the server remains authoritative.
- Success messages link to the created record or job.
- Partial success MUST show successes and failures separately.

### 7.5 Accessibility and responsiveness

- Target WCAG 2.2 AA for core workflows.
- Full keyboard operation, visible focus, semantic landmarks, and accessible names.
- Minimum contrast requirements and no color-only status communication.
- Tables become scrollable or prioritized-card layouts on small screens; critical actions remain reachable.
- Touch targets and form labels MUST be usable on technician mobile devices.
- Dates, numbers, currencies, and text direction are locale-aware, including RTL readiness.

## 8. Identity, Authentication, Authorization, and Auditing

### 8.1 Authentication

- Secure password hashing with a current memory-hard algorithm and tuned parameters.
- HTTP-only, secure, same-site cookies for browser sessions, or an equivalent reviewed OIDC flow.
- MFA using TOTP initially; SMS/email OTP MAY be additional factors but SHOULD NOT be the only high-security option.
- Recovery codes are one-time, hashed at rest, and regenerated with notification.
- Login throttling uses account and network signals without enabling trivial denial of service.
- Password reset tokens are short-lived, single-use, and never logged.
- Users can list and revoke active sessions.
- Sensitive actions MAY require step-up authentication.
- Service/API tokens are distinct from browser sessions and support expiry, scope, rotation, and revocation.

### 8.2 Authorization model

Use RBAC plus scope rules:

```text
Permission: billing.invoice.void
Scope: tenant + allowed branches
Additional rule: cannot void an invoice in a locked period
```

Permission naming convention:

```text
<module>.<resource>.<action>
Examples:
subscriber.subscriber.read
subscriber.service.suspend
billing.payment.refund
finance.journal.post
network.nas.manage
network.session.disconnect
partner.wallet.adjust
```

Scope dimensions:

- Platform
- Tenant
- Branch set
- Area set
- Partner/descendant hierarchy
- Owned/assigned records
- Self

Default deny applies. Role changes invalidate cached authorization. Permissions MUST be tested at API and background-job entry points.

### 8.3 Role templates

Provide editable templates for owner, branch manager, finance manager, cashier, sales agent, network admin, support agent, technician, reseller, retailer, auditor, and read-only viewer. Templates are starting points, not hidden hard-coded exceptions.

### 8.4 Impersonation and delegated support

- Requires a dedicated permission and a reason.
- MUST show a persistent banner and provide immediate exit.
- Cannot bypass tenant boundaries or elevate beyond the impersonator's own authority.
- Sensitive credentials and full payment data remain protected.
- Start, end, actions, and target user are audited.

### 8.5 Comprehensive audit and activity records

#### Objective and meaning of “everything”

Every meaningful action by any human or automated actor MUST be traceable. This includes platform operators, tenant owners, staff, partners, subscribers, API clients, integrations, schedulers, TypeScript workers, and Rust network services. Platform superadmins and break-glass accounts have no silent bypass.

“Everything” means business, security, financial, administrative, integration, and network actions, including attempts that fail or are denied. It does not mean recording mouse movements, every keystroke, secrets, full packet contents, or unlimited routine page views. Those would create excessive risk and cost without improving accountability.

#### Separate log families

1. **Business audit trail:** creates, updates, state transitions, approvals, corrections, imports, exports, and configuration changes.
2. **Security log:** login/logout, failed login, MFA enrollment/verification/reset, recovery, session/token revocation, role/scope changes, denied authorization, suspicious activity, and break-glass use.
3. **Sensitive-access log:** document download, identity-data view, approved secret reveal/rotation, subscriber export, financial export, and other specifically classified reads.
4. **Network-operation log:** requested intent, policy version, command/adapter, target NAS/OLT/service, each attempt, provider/device response, observed result, reconciliation, and final status.
5. **Integration log:** payment/SMS/email/webhook/provider operation metadata, signature result, provider event/reference, retry, status, and safe error category.
6. **Technical diagnostic logs:** application errors, latency, resource use, and traces used for debugging; these are not a substitute for the audit trail.
7. **RADIUS/session telemetry:** authentication and accounting records with their own high-volume storage/retention design; selected security-relevant outcomes link into the audit trail.

Each family has appropriate volume, indexing, access, and retention. Correlation IDs link them without duplicating every record everywhere.

#### Actions always audited

- Authentication success/failure, logout, password/MFA/recovery changes, sessions, API-token creation/use policy/revocation.
- User, role, permission, membership, branch, area, partner-parent, and scope changes.
- Impersonation start/end and every action during impersonation, with both actor and effective user.
- Subscriber/service creation, activation, renewal, package change, suspension, reconnection, termination, transfer, merge, and bulk changes.
- Invoice issue/void/credit, payment creation/allocation/refund/chargeback, wallet adjustment, commission-rule change, settlement, expense, journal reversal, and fiscal-period close/reopen.
- Package/price/tax/policy changes and publication, including the previous and new version references.
- NAS/router/OLT/ONU configuration, IP assignment/release, CoA/Disconnect, provisioning retry/replay, manual reconciliation, and mass network actions.
- Imports, exports, report downloads, document access/verification, notice audiences, and bulk messaging.
- Settings, branding, integration, webhook, API-client, feature-entitlement, license, backup, restore, retention, and support-access changes.
- Scheduler/worker/network-agent decisions and outcomes, including skipped work, duplicates suppressed, partial success, retries, dead letters, and manual intervention.
- Audit-log search/export/access and any approved retention operation.

#### Audit-event schema

Each event SHOULD contain:

- `event_id` and schema version.
- `occurred_at` from the trusted application/service clock and `recorded_at` from the audit store; optional device-observed time is separate.
- Tenant, branch, and relevant organizational scope.
- Actor type (`user`, `api_client`, `integration`, `scheduler`, `worker`, `network_agent`, or `system`) and actor ID.
- Effective user, impersonator/delegator, initiating user/event, and session/token reference where applicable.
- Source channel, service name/release, Rust agent ID, source IP, and safe user-agent/device metadata where lawful.
- Action, resource type, resource ID, and human-safe reference for display.
- Request ID, correlation ID, causation ID, job ID, and parent bulk-operation ID.
- Outcome: succeeded, failed, denied, partial, skipped, or duplicate-suppressed.
- Safe error code/reason category; sensitive actions require a user-supplied reason where configured.
- Previous/new resource versions and field-level before/after changes for approved fields.
- Redacted structured metadata and links to related jobs/provider/session records.
- Optional integrity fields such as previous batch hash, event/batch hash, and external manifest reference.

A bulk operation has one parent audit event plus item-level outcomes. A background action preserves the original initiating actor/event instead of appearing as an unexplained `system` action. A network action distinguishes requested, sent, acknowledged, observed, and reconciled outcomes.

#### What MUST NOT be logged

- Plain passwords, password hashes, PPPoE/Hotspot credentials, RADIUS/shared secrets, private keys, or recovery codes.
- Session cookies, access/refresh tokens, API secrets, MFA/OTP values, or full authorization headers.
- Full card numbers, CVV, bank credentials, gateway signing secrets, or unredacted sensitive payment payloads.
- Document contents, unnecessary identity numbers, or personal data unrelated to the event.
- Arbitrary request/response bodies by default.

Use stable references and irreversibly redacted/masked fields. Before/after diffs use field-specific redaction policies rather than a generic blacklist alone. Audit access itself is permission-controlled because logs contain sensitive operational metadata.

#### Recording consistency and failure behavior

- A business mutation and its authoritative audit record MUST be committed in the same PostgreSQL transaction whenever the mutation changes security, money, entitlements, service lifecycle, or network desired state.
- If the mandatory audit record cannot be written for one of these critical mutations, the mutation fails; it MUST NOT silently proceed unaudited.
- The transactional outbox forwards audit events to archival/analytics storage. High-volume sensitive-read and diagnostic events MAY use a reliable buffered path with backlog/loss alerts.
- Rust services receive signed, scoped job envelopes containing actor, tenant, correlation, causation, desired-state version, and idempotency data. They return attempt/result events over an authenticated channel. The business backend remains the authority for actor intent; device observations are separately attributable to the agent.
- Every API request and async job carries correlation IDs across TypeScript, Rust, external-provider references, and user-visible support diagnostics.
- Server time is synchronized and clock drift is monitored. Client-provided timestamps are never authoritative for audit ordering.

#### Tamper resistance

- Normal application and tenant-admin roles have no update/delete permission on audit records.
- The audit-writing database identity has append-only privileges; schema/retention operations use separate controlled identities.
- Audit tables are partitioned and protected from ordinary ORM update/delete paths.
- Periodic signed/hash-chained batch manifests SHOULD be written to independent append-only/WORM-capable storage so later database tampering is detectable.
- Hash chaining alone is not presented as sufficient protection against a privileged attacker rewriting the whole chain; independent manifests/anchors and restricted infrastructure access are required.
- Break-glass database/infrastructure access is exceptional, alerted, and reviewed. Backup access is also restricted because backups contain audit history.
- A blockchain is not required.

#### Audit explorer and record timelines

Authorized users can filter by tenant/branch, actor, effective user, action, resource, outcome, IP, request/correlation/job ID, and time range. A subscriber, invoice, partner, NAS, ticket, or settings record has a chronological timeline combining relevant audit events without exposing events outside the viewer's scope.

Diff views hide unchanged secrets and unauthorized fields. Users can open the related bulk job, network attempts, payment events, or integration deliveries. Audit export requires a dedicated permission and is itself audited. No normal UI offers audit editing or deletion.

#### Alerts and review

Security/operations alerts SHOULD cover repeated denied access, unusual login/MFA changes, privilege elevation, break-glass use, large/sensitive exports, unusual wallet or payment adjustments, fiscal-period reopening, NAS secret rotation, mass disconnect/suspension, audit pipeline backlog/data loss, and disabled retention/archival jobs. Alerts link to a review runbook and must avoid leaking event details into insecure channels.

#### Indexing, retention, and volume

Partition by event time and index common paths such as tenant + time, actor + time, resource type/ID + time, outcome + time, and correlation ID. Routine technical debug logs have short retention; security, sensitive-access, business, network, and financial audit records have category-specific approved retention. Financial records may need to remain for the jurisdiction's statutory period. Retention is not “forever” by default and MUST be reconciled with privacy/erasure obligations.

Archival keeps older events searchable through a controlled process. Volume estimates MUST include peak API actions, sensitive reads, bulk item results, network attempts, and imported history. Audit export files expire and remain tenant-scoped.

#### Audit verification requirements

Tests MUST prove that mutations create exactly one intended authoritative event; denied/failed actions are recorded safely; retries do not create misleading duplicate business events; system/Rust actions preserve causation; secrets never appear in fixtures or payloads; tenant isolation applies to logs and exports; audit-write failure blocks critical mutations; append-only permissions work; manifest verification detects altered test records; and high event volume does not block core AAA or payment processing.

## 9. Organization, Branch, Staff, and Partner Management

### 9.1 ISP tenant configuration

Each ISP tenant MUST define:

- Legal name, trading name, logo, support contacts, and address.
- Default language, timezone, date format, currency, and fiscal-year start.
- Invoice/receipt numbering and tax-registration details.
- Default billing, grace, suspension, and notification policies.
- Enabled modules and integration configurations.
- Password, MFA, session, and API-token policies.
- Data-retention and document-verification policies.

Tenant creation SHOULD support cloning selected non-sensitive configuration from a template. Subscribers, balances, credentials, provider secrets, and posted financial records MUST NOT be cloned casually.

### 9.2 Branch lifecycle

Branch states: `draft`, `active`, `disabled`, `archived`.

Rules:

1. A disabled branch prevents new operational activity but preserves reporting and history.
2. Existing subscriber service behavior on branch disable MUST be explicit; it MUST NOT implicitly disconnect everyone.
3. A branch with dependent records cannot be hard-deleted.
4. Branch transfers require validation of areas, package availability, partner scope, IP/NAS assignments, wallet ownership, and open work orders.
5. Reports MUST identify the historical branch as well as the current branch where required.

### 9.3 Areas and departments

- Areas form a tenant-local tree, such as region → city → zone → street.
- Area groups support operational grouping without changing the primary hierarchy.
- Prevent cycles and deletion with active dependencies.
- Staff MAY receive area scopes independent of branch scopes.
- Departments support ticket assignment and staff organization.
- Geocoded coordinates are optional and require validation and privacy-aware retention.

### 9.4 Staff lifecycle

Invitation/onboarding flow:

1. Authorized user enters identity, contact, membership, branch, department, and role details.
2. System validates unique contact rules and sends a short-lived invitation.
3. Invitee verifies contact, sets credentials, and enrolls MFA if required.
4. Membership becomes active only after required verification.
5. All role and scope assignments are audited.

Offboarding flow:

1. Disable interactive access and revoke sessions/tokens.
2. Reassign open tickets, work orders, owned subscribers, and approval responsibilities.
3. Preserve authorship and historical attribution.
4. Record final balance/settlement where applicable.
5. Do not delete the historical user record.

### 9.5 Partner hierarchy

Partner types MAY include reseller, sub-reseller, and retailer, but the data model SHOULD use one `partners` entity plus a typed hierarchy rather than duplicate tables.

Each partner profile includes:

- Owner and parent partner.
- Branch/area operating scope.
- Commercial model: wholesale, commission, or hybrid.
- Assigned package price lists.
- Wallet, credit limit, settlement terms, and tax details.
- Permitted subscriber and staff operations.
- Branding and portal options if enabled.
- Status, verification documents, and contract references.

Hierarchy changes require a preview of affected subscribers, unsettled commissions, open invoices, price assignments, and reporting ownership. Historical commissions remain attributed to the hierarchy in effect when earned.

## 10. Subscriber CRM and Service Lifecycle

### 10.1 Subscriber data groups

**Identity and contact**

- Customer reference, type, display/legal name, and optional business details.
- Username, portal contact, phone, secondary phone, and email.
- Identity type/number and verification state.
- Preferred language, notification preferences, and timezone if overridden.
- Salesperson, partner owner, branch, and acquisition source.

**Address and location**

- Billing and installation addresses stored separately when needed.
- Country, administrative regions, area, street, landmark, and postal code.
- Latitude/longitude and map verification status.
- POP/box and OLT/ONU assignment belong to the installed service, not merely the person.

**Commercial**

- Billing type, price list, tax exemption, credit terms, and deposit.
- Account balance summaries derived from authoritative financial records.
- Custom fields defined per tenant with type and validation.
- Tags, notes, documents, and communication preferences.

**Service credentials and network**

- Services have their own usernames/credential references, connection type, package, NAS group, and policy.
- PPPoE/Hotspot/static-IP service details MUST NOT be overloaded into unrelated subscriber columns.
- Secrets MUST be redacted from normal responses, logs, exports, and audit diffs.

### 10.2 Subscriber creation

Main flow:

1. Select branch, owner/partner, service location, and customer type.
2. Enter identity/contact fields and run duplicate checks.
3. Select or create an installation address.
4. Choose service type, package, price, billing anchor, and initial term.
5. Select available NAS/IP/OLT/ONU options where applicable.
6. Set credentials through a secure workflow; never display them in audit logs.
7. Record installation fee, deposit, discount, tax, and first invoice behavior.
8. Preview commercial and network actions.
9. Commit CRM/billing records transactionally and publish provisioning through the transactional outbox.
10. Show the subscriber profile and independent provisioning status.

Duplicate detection SHOULD use normalized phone/email/identity, username, installation address, and network identifiers. The user MUST see possible matches and require explicit permission to override.

### 10.3 Subscriber 360° profile

The profile MUST provide:

- Header with customer reference, contact, owner, service summary, due summary, and data-freshness indicator.
- Overview with installation details and actionable alerts.
- Services with independent lifecycle and package history.
- Current online session, IP/MAC, NAS, uptime, rates, and last observed time.
- Invoices, payments, receipts, credit notes, ledger, deposits, and balances.
- Usage charts with selectable ranges and units.
- Authentication failures, sessions, CoA/disconnect events, and provisioning jobs.
- OLT/ONU details and optical diagnostics where supported.
- Tickets, notices, messages, documents, notes, and audit activity.

Actions MUST be permission- and state-dependent: activate, renew, change package, add payment, adjust wallet, suspend, reconnect, disconnect session, update policy, schedule termination, and create ticket.

### 10.4 Activation and renewal

Activation MUST define:

- Whether an invoice is required and its due date.
- Whether payment is required before provisioning.
- Service start/end and proration.
- Partner price/commission effects.
- Initial network policy and static/dynamic addressing.
- Failure compensation when CRM succeeds but provisioning fails.

Renewal MUST be idempotent for a given subscription and target service period. Double-clicking, duplicate scheduler execution, or repeated payment webhook MUST NOT extend service twice.

### 10.5 Package change

Support immediate and next-renewal changes.

The preview MUST show:

- Unused current-period value and new-package charge.
- Proration and rounding.
- Tax and discount effects.
- New service dates.
- Required payment or generated credit.
- Network policy differences and whether CoA/reconnect is needed.
- Partner commission adjustments.

Historical package versions remain attached to prior subscription periods.

### 10.6 Suspension, grace, expiry, and termination

- **Grace:** service remains subject to a configured policy for a defined period.
- **Billing suspension:** triggered by overdue/dunning rules.
- **Administrative disable:** explicit user action with reason.
- **Network suspension:** desired access policy, independent of router command success.
- **Termination:** ends future billing and releases resources only after dependencies are handled.

Reconnection MUST re-evaluate current package, outstanding balances, policy, and network configuration rather than blindly reversing an old command.

### 10.7 Import and export

Import stages:

1. Download a versioned template and field definition.
2. Upload CSV/XLSX to private storage.
3. Detect encoding/delimiter and map columns.
4. Validate rows without making changes.
5. Show valid, warning, and invalid counts with row-level errors.
6. Resolve duplicate policy explicitly: reject, update permitted fields, or skip.
7. Execute asynchronously in bounded batches.
8. Store original-file checksum, mapping, actor, summary, and error report.
9. Provision/bill only according to selected options; never surprise users with hidden side effects.
10. Support safe retry of failed rows using an idempotency key.

Exports MUST be scope-checked at generation time, not only when requested. Generated files are private, access-logged, and automatically expired.

### 10.8 Bulk operations

Bulk activation, payment, service update, package migration, owner change, and deletion/termination MUST use a common job framework with selection snapshot, filter definition, preview, item results, checkpointing, cancellation rules, and reconciliation. A bulk job MUST NOT claim full success when individual items failed.

## 11. Service Catalog, Packages, Policies, and Pricing

### 11.1 Package definition

A package SHOULD contain:

- Name, code, description, service type, visibility, and enabled state.
- Billing type and cycle: fixed days, weekly, monthly, yearly, fixed calendar expiry, or custom.
- Service duration, renewal limit, trial eligibility, and grace policy.
- Download/upload rates, burst parameters, priority, and vendor-neutral policy reference.
- Data quota, session-time quota, and quota-exhaustion behavior.
- Expired/disabled behavior and fallback policy.
- Eligible NAS groups, branches, areas, partners, and subscriber types.
- Base prices and separately assigned partner price lists.
- Tax/fee rules, installation charge, deposit, and renewal charge.
- Captive/portal availability and self-service migration rules.

### 11.2 Versioning

Published packages that have been used SHOULD be versioned. Price or policy edits apply according to an explicit choice:

- New purchases only.
- Next renewal for existing subscriptions.
- Immediate network-policy update without retroactive price change.
- Controlled migration with preview.

Historical invoices MUST retain package name, description, quantity, price, tax, and policy snapshot values.

### 11.3 Dynamic allocation

Allocation rules can vary bandwidth or policy by day and time. The engine MUST define:

- Timezone and day boundaries.
- Overlap precedence.
- Behavior when no interval matches.
- Minimum transition debounce to prevent rapid CoA loops.
- Handling of offline subscribers at transition time.
- Reconciliation after router or application downtime.

### 11.4 Tax and fee formulas

Support flat and percentage components first. Complex formulas MUST use a restricted, versioned expression evaluator with an allow-listed grammar; arbitrary script evaluation is prohibited.

Invoice calculation order SHOULD default to:

1. Quantity × unit price.
2. Line-level adjustments.
3. Line discount according to its rule.
4. Taxable subtotal.
5. Tax components in configured order.
6. Non-taxable fees.
7. Invoice-level rounding.
8. Payments/credits applied separately from the invoice total.

The actual jurisdiction-specific order is TBD and MUST have golden calculation examples.

### 11.5 Quotas

- Accounting counters are cumulative only within the defined quota period.
- Rollover, top-up, and reset rules are explicit.
- Usage estimates MUST account for missing, duplicate, and late RADIUS records.
- Exhaustion action is queued once per threshold crossing and reconciled.
- Users see used, remaining, reset time, and last-updated time.

## 12. Subscriptions, Billing, Invoicing, and Dunning

### 12.1 Subscription model

A subscription links a subscriber service to package version, price snapshot, billing cycle, payment terms, owner, and renewal policy. Multiple services MAY have independent subscriptions.

Minimum fields include service period, next billing date, next renewal date, anchor rule, auto-renew flag, grace policy, cancellation date, and current lifecycle state.

### 12.2 Billing run

Each scheduled run MUST:

1. Acquire a distributed lock for its tenant and billing window.
2. Select eligible subscriptions using an indexed due-date query.
3. Create a unique billing-run item for subscription + target period.
4. Recalculate from the applicable versioned package and approved overrides.
5. Generate at most one fiscal document per intended charge.
6. Post ledger entries transactionally with invoice issuance.
7. Apply available credit only according to explicit auto-apply rules.
8. Update next billing dates transactionally.
9. Queue notifications and any required network actions.
10. Record run totals, failures, duration, and correlation IDs.

Scheduler failure after commit but before status update MUST be safe to retry.

### 12.3 Proration

Default daily proration proposal:

```text
unused_credit = current_period_net_price × unused_days / current_period_billed_days
new_charge     = new_period_price × covered_days / new_period_billed_days
```

Calendar-month proration MUST define whether actual days or a fixed 30-day convention is used. Installation, discounts, taxes, credits, and rounding MUST have separate test vectors. No proration formula goes live without stakeholder-approved examples.

### 12.4 Invoice fields

- Tenant/branch and customer billing snapshot.
- Number, issue date, due date, currency, and fiscal period.
- Seller identity/tax details and customer identity/tax details.
- Lines with service period, package snapshot, quantity, unit price, discount, tax, and total.
- Subtotal, discount, tax, fee, total, paid, credit-applied, and balance-due.
- Payment instructions, notes, terms, and template version.
- State, posted journal reference, and original/replaced-document references.

### 12.5 Invoice lifecycle

- Draft invoices MAY be edited before issue.
- Issuing assigns the final number, locks commercial fields, and posts accounting entries.
- Payment changes paid state through allocations, not direct edits.
- Overdue is derived from due date, balance, and applicable terms.
- Cancellation after issue uses void/credit rules appropriate to jurisdiction.
- Locked financial periods require adjustment in an open period.
- PDFs SHOULD be regenerated deterministically or stored immutably according to legal requirements.

### 12.6 Auto-renewal

1. Evaluate eligibility before expiry.
2. Generate/confirm the renewal invoice and period idempotently.
3. Attempt configured payment or wallet debit.
4. If successful, extend service and issue notification.
5. If funds are insufficient, apply configured grace/dunning behavior.
6. Never loop payment attempts aggressively; use a retry schedule and provider rules.
7. Record every decision and state transition.

### 12.7 Dunning

Dunning schedules define reminders before due date, on due date, after due date, grace start, suspension, and final termination. Each step has channel, template, recipient, quiet-hour policy, and escalation. Notifications MUST NOT suspend service; the billing policy engine makes that decision separately.

## 13. Payments, Gateways, Refunds, and Reconciliation

### 13.1 Payment intent

Every online payment begins with a tenant-scoped payment intent containing amount, currency, customer, invoice allocations or wallet purpose, return URLs, expiry, provider, idempotency key, and metadata allow-list.

The amount MUST come from authoritative server records. Client-supplied totals are never trusted.

### 13.2 Provider adapter contract

Adapters SHOULD expose a consistent subset of:

- Create checkout/payment session.
- Query provider status.
- Verify and parse webhook/IPN.
- Capture or cancel where supported.
- Refund fully or partially.
- Retrieve settlement/payout details where supported.
- Health-check configuration without exposing secrets.

Unsupported operations MUST return explicit capability errors rather than fake success.

### 13.3 Webhook processing

1. Read the raw body required for signature verification.
2. Verify provider signature, timestamp, environment, and merchant identity.
3. Persist provider event ID and payload hash securely.
4. Return duplicate success without reapplying a previously processed event.
5. Match payment intent/provider reference using deterministic rules.
6. Validate amount, currency, tenant, and state transition.
7. Post payment and allocations transactionally.
8. Queue renewal/provisioning/notifications.
9. Store processing result and diagnostic code without leaking sensitive payloads.
10. Requeue transient errors; quarantine invalid or ambiguous events for review.

### 13.4 Manual payments

Cash and bank entries require method, amount, date, payer, receiver/account, reference, optional evidence, and allocation. Receipt generation and ledger posting are atomic. Backdated entries in locked periods are prohibited without an authorized adjustment process.

### 13.5 Refunds and chargebacks

- Refunds reference the original successful payment.
- Cumulative refunds cannot exceed refundable amount unless a separate adjustment is authorized.
- Refund approval MAY require dual control.
- Gateway success and accounting posting are reconciled through states, never assumed simultaneous.
- Chargebacks create receivable/adjustment entries and trigger configurable service review, not automatic deletion.

### 13.6 Reconciliation

Daily jobs SHOULD compare internal successful payments/refunds with provider transactions and settlement reports. Differences are categorized: missing internal, missing provider, amount mismatch, currency mismatch, duplicate, pending too long, fee mismatch, or payout mismatch. Resolution is audited.

## 14. Double-Entry Accounting and Financial Management

### 14.1 Accounting principles

- Every posted journal has at least two balanced lines in the same base currency.
- `sum(debit) = sum(credit)` is enforced in application and database constraints where practical.
- Journal header and lines post in one database transaction.
- Posted entries are immutable; reversal creates a linked opposite journal.
- Balance caches are derived and rebuildable.
- Operational deletion never changes historical revenue or cash.
- Tenant, branch, fiscal period, event source, and correlation ID are mandatory.

### 14.2 Illustrative chart of accounts

Final accounts and tax mapping require accountant approval.

| Code | Account | Type | Typical use |
|---|---|---|---|
| 1000 | Cash | Asset | Cash collections |
| 1010 | Bank | Asset | Bank settlements |
| 1020 | Gateway clearing | Asset | Provider funds not yet settled |
| 1100 | Accounts receivable | Asset | Issued unpaid customer invoices |
| 1200 | Inventory | Asset | Stock held |
| 1500 | Network equipment | Asset | Capital equipment if enabled |
| 2000 | Accounts payable | Liability | Supplier obligations |
| 2100 | Customer deposits | Liability | Refundable deposits |
| 2110 | Partner wallet liability | Liability | Unused prepaid partner funds |
| 2120 | Customer unapplied credit | Liability | Advances/overpayments |
| 2200 | Tax payable | Liability | Collected output tax |
| 4000 | Internet service revenue | Revenue | Recurring service |
| 4010 | Installation revenue | Revenue | Installation charges |
| 4100 | Equipment revenue | Revenue | Sold equipment |
| 5000 | Bandwidth/upstream cost | Expense | Wholesale connectivity |
| 5100 | Gateway fees | Expense | Payment-provider charges |
| 5200 | Partner commission | Expense/contra-revenue | According to approved policy |
| 5300 | General operating expense | Expense | Operating costs |
| 6100 | Inventory COGS | Expense | Equipment consumed/sold |

### 14.3 Example postings

Amounts below are illustrative, not tax advice.

**Issued service invoice for 100 plus 10 tax**

- Debit Accounts receivable 110.
- Credit Internet service revenue 100.
- Credit Tax payable 10.

**Customer pays 110 in cash**

- Debit Cash 110.
- Credit Accounts receivable 110.

**Partner adds 500 to prepaid wallet**

- Debit Bank/Cash/Gateway clearing 500.
- Credit Partner wallet liability 500.

**Partner consumes 100 wallet credit for subscriber service**

- Debit Partner wallet liability 100.
- Credit Accounts receivable or revenue according to the invoice/payment sequence 100.

The implementation MUST use one consistent sequence so revenue is not recognized twice.

**Gateway fee of 2 deducted from a 100 settlement**

- Debit Gateway clearing/Bank according to settlement stage 98.
- Debit Gateway fee expense 2.
- Credit Gateway clearing/receivable from provider 100.

### 14.4 Fiscal periods and close

- Periods: open, soft-closed, closed.
- Soft close MAY permit authorized adjustments with reason.
- Hard close prevents posting before the cutoff.
- Close checklist includes unreconciled payments, draft journals, suspense entries, negative stock, and unbalanced imported data.
- Reopening requires elevated permission, reason, and audit event.

### 14.5 Expenses and supplier bills

Expenses capture supplier/payee, category, branch, date, payment/account, tax, reference, attachment, approval, and optional subscriber/work-order relationship. Supplier bills distinguish obligation from payment. Approval thresholds and segregation of duties SHOULD be configurable.

### 14.6 Financial reports

- Trial balance.
- Profit and loss by tenant/branch and comparison period.
- Balance sheet as of a date.
- Cash flow using a clearly stated direct or indirect method.
- Accounts receivable aging: current, 1–30, 31–60, 61–90, 90+.
- Accounts payable aging when supplier bills enabled.
- Tax summary and detailed taxable transactions.
- Revenue by package, branch, area, partner, and service type.
- Cash collection by cashier/method/account.
- Wallet liability, partner outstanding, and settlement reports.
- Deferred revenue schedules if required by the approved accounting policy.

Report formulas MUST be documented, drillable to source journals, and reproducible using a consistent as-of timestamp.

## 15. Reseller Economics, Wallets, Commissions, and Settlements

### 15.1 Supported commercial models

**Wholesale model:** partner purchases service at an assigned wholesale price and may collect a separate retail price. ISP recognizes according to its approved contractual and accounting policy.

**Commission model:** ISP bills/collects retail revenue and accrues partner commission according to eligible sale or collection events.

**Hybrid:** combines wallet purchases and commissions only under explicit rules; it MUST NOT double-count margin.

The commercial model is selected on the versioned partner agreement, with wholesale and commission both supported from the partner module's initial implementation. The selected model controls checkout/activation, pricing, collection ownership, journal mapping, reports, and portal wording. A wallet is a settlement mechanism and MAY be used with either model; it is not itself a commercial model. Changing models requires an effective date and a preview of open invoices, unsettled commissions, wallet balances, active subscriptions, and historical-report behavior. Existing transactions retain their original model and rule versions.

### 15.2 Price assignment

Price lists define package, partner/hierarchy level, wholesale cost, allowed retail range, default retail price, commission type/value, effective dates, and approval. A subscriber transaction uses the version effective at the transaction event, not a future edited value.

### 15.3 Wallet rules

- Separate available, held, pending, and negative/credit balances where needed.
- Top-ups may be pending until confirmed.
- Debit holds prevent concurrent overspending.
- Credit limit and overdraft rules are partner-specific and audited.
- Wallet adjustments require reason, permission, and balanced journal entries.
- Wallet statements show opening, debits, credits, holds, releases, and closing.
- Transfers between wallets require both sides and an atomic transaction.

### 15.4 Commission rules

Each rule MUST define:

- Trigger: invoice issued, payment collected, activation, renewal, or settlement.
- Base: net service price, collected amount excluding tax, fixed amount, or margin.
- Percentage/fixed value and rounding.
- Hierarchy distribution and caps.
- Clawback on refund, credit note, chargeback, or failed activation.
- Eligibility and effective dates.

Multi-level commissions use a snapshot of the hierarchy and rule versions at earning time. Cycles and excessive hierarchy depth are rejected.

### 15.5 Settlement

Settlement batches collect eligible commissions/payables or partner collections over a period. The preview lists included entries, adjustments, opening/closing balances, and exclusions. Approval locks the batch; payment creates a linked settlement transaction. Partial settlement and rejection reasons MUST be supported.

# Part II — Network and Operations Specification

## 16. RADIUS, NAS, IPAM, and Router Integration

### 16.1 Network architecture

```text
Subscriber CPE
    │ PPPoE / Hotspot / DHCP
    ▼
NAS / BNG / Router ───── RADIUS Access-Request ─────▶ FreeRADIUS
    │                                                │        │
    │◀─── Access-Accept/Reject + service attributes ─┘        ▼
    │                                                   RADIUS SQL/policy
    ├── Accounting Start/Interim/Stop ───────────────▶ Accounting ingestion
    │                                                         │
    │◀── CoA / Disconnect ─────────────────────────── Network worker
    │                                                         │
    └◀──────────── authenticated management adapter ──────────┘
                                                              │
CRM desired service state ─▶ outbox/job ─▶ adapter ─▶ observed state/reconciliation
```

FreeRADIUS MUST be treated as a proven AAA component. The project MUST NOT implement the RADIUS protocol from scratch. The control plane MUST NOT add avoidable synchronous API dependencies to the authentication packet path.

### 16.2 NAS onboarding

NAS registration fields:

- Tenant/branch, name, description, type, vendor, model, and firmware.
- RADIUS source IP or approved network range.
- NAS identifier and secret reference.
- CoA/Disconnect port and secret reference where separate.
- Management connection type, address, port, and credential reference.
- Timezone, SNMP details where applicable, and NAS groups.
- Supported capabilities and enabled service types.
- Status, last-seen time, configuration version, and health summary.

Secrets are write-only in the normal UI, encrypted at rest, excluded from exports, and rotated through a controlled process. Source-IP restrictions and firewall rules are documented and verified.

### 16.3 Policy model

Policies SHOULD be vendor-neutral at the business level and compiled to vendor-specific RADIUS attributes by adapters.

A policy can define:

- Download/upload rates, burst, priority, and address list.
- Dynamic/static IPv4 address and pool.
- IPv6 address/prefix and delegated prefix pool.
- VLAN, VRF, routing realm, DNS, and session timeout where supported.
- Idle timeout, simultaneous session limit, and allowed service.
- Quota and restricted/expired profiles.
- Additional validated dictionary attributes for advanced users.

The UI MUST show compilation preview and unsupported-attribute warnings before activation. Unknown dictionary entries cannot be silently dropped.

### 16.4 Authentication flow

1. FreeRADIUS receives Access-Request from a known NAS source.
2. NAS identification and user lookup occur through controlled SQL/views/functions.
3. Account, service, expiry, suspension, quota, NAS, MAC, and simultaneous-session rules are evaluated.
4. Credentials are verified using the supported authentication method.
5. Accept response contains compiled package/override attributes; reject response uses a safe reason code.
6. Authentication result is logged with tenant, username reference, NAS, IP/MAC where available, reason category, and correlation data.
7. Passwords and sensitive request contents are never written to application logs.

Reject behavior during database failure MUST follow an explicit fail-closed/fail-open design. For paid network access, fail-closed is the safe default unless local resilience requirements specify otherwise.

### 16.5 Accounting ingestion

Support Start, Interim-Update, Stop, and Accounting-On/Off where applicable.

Requirements:

- Identify sessions using a composite strategy including accounting session ID, NAS, username, and start timestamp; do not assume one field is universally unique.
- Duplicate packets MUST be idempotent.
- Out-of-order Stop and Interim records MUST not corrupt totals.
- Counter wrap/reset and 32/64-bit octet fields MUST be handled correctly.
- Impossible negative deltas are flagged for reconciliation.
- Interim updates upsert current session and append/aggregate historical usage according to retention policy.
- Stop finalizes duration/octets, termination cause, and observed state.
- Stale sessions close or become unknown after a configurable timeout; they do not remain online forever.
- High-volume writes use batching/partition-aware access without blocking the admin UI.

A sizing approximation is:

```text
interim_events_per_second ≈ concurrent_sessions / interim_interval_seconds
total_accounting_rate      ≈ interim_events_per_second + starts_per_second + stops_per_second
```

Actual benchmark targets MUST include retransmissions and burst peaks.

### 16.6 CoA and Disconnect

Every change/disconnect request includes target service/session, desired policy, reason, actor/event source, idempotency key, and expiry. Responses are recorded with result and error category. The job retries only safe transient failures and respects NAS rate limits.

A Disconnect is not the same as service suspension. A disconnected session can reconnect unless authorization policy also denies or restricts it.

### 16.7 Router adapters

Initial MikroTik capabilities:

- Connection test and RouterOS identity/version/capability detection.
- Active PPPoE/Hotspot session query.
- Session disconnect.
- Simple-queue or supported policy synchronization where required.
- Interface traffic counters and selected live monitoring.
- CPU, memory, uptime, and basic health.
- Static configuration checks for RADIUS/API prerequisites.

Rules:

- Use least-privilege API accounts and encrypted transport where supported.
- Restrict source addresses and management exposure.
- Set connect/read/operation timeouts and bounded concurrency per device.
- Sanitize all values used in commands.
- Arbitrary router command execution is disabled by default and requires a separately reviewed high-risk feature if ever added.
- Reconcile created/updated objects using stable external IDs or comments that do not expose sensitive data.

Cisco, Juniper, vBNG, and other vendors MUST use separate tested adapters or generic RADIUS policies; MikroTik support MUST NOT be advertised as proof of vendor-specific management support.

### 16.8 IP address management

- IPv4/IPv6 pools with tenant/branch/NAS scope.
- Static assignments and dynamic pool allocations.
- Prefix lengths, gateway/DNS metadata, exclusions, reservations, and status.
- Uniqueness checks prevent duplicate active assignments.
- Assignment/release history includes service and actor.
- Address release on termination follows a delay/safety rule.
- Utilization and exhaustion alerts are available.
- Import detects overlaps and malformed prefixes before commit.

### 16.9 Desired-state reconciliation

For each managed object, store desired version, observed version/hash, last successful sync, last error, and next retry. Reconciliation jobs classify:

- In sync.
- Missing remotely.
- Drifted remotely.
- Missing locally but present remotely.
- Unsupported capability.
- Unreachable/unknown.

Automatic remediation MUST be limited to owned objects and approved actions. Unexpected customer-owned router configuration is reported rather than overwritten.

### 16.10 Automated service control

Billing emits an event such as `service.suspension_requested`. The network layer calculates desired access and provisions it. Payment does not directly execute a router command inside a database transaction. The UI displays `suspension pending`, `suspended`, or `suspension failed` distinctly so staff can act safely.

## 17. FTTH, OLT, ONU, Topology, and Outage Management

### 17.1 Scope and adapter strategy

Start with one confirmed OLT vendor and model. Define a common adapter contract for discovery, capability detection, ONU inventory, authorization, status, optical metrics, and supported configuration. SNMP, SSH, NETCONF, or vendor API transports MUST be isolated behind adapters with command allow-lists and parsed outputs.

### 17.2 FTTH entities

- OLT chassis/device, management address, vendor/model/firmware, location, and credentials reference.
- Shelves, slots, cards, PON ports, and uplinks.
- Splitters and optional splitter ports.
- POPs, cabinets, distribution boxes, closures, and service areas.
- ONUs with serial, MAC, model, PON location, authorization state, and firmware.
- Subscriber service-to-ONU assignment and assignment history.
- Optical measurements, alarms, last-seen, and polling-job history.

### 17.3 ONU lifecycle

States MAY include discovered, unauthorized, authorized/unassigned, assigned, online, offline, LOS, disabled, replaced, and retired.

Provisioning flow:

1. Select OLT/PON and discovered ONU or enter validated serial.
2. Map to subscriber service and installation location.
3. Select line/service profile and optional VLAN according to permissions.
4. Preview existing assignment and configuration differences.
5. Queue vendor-specific authorization/configuration.
6. Confirm observed state before reporting full success.
7. Record serial assignment and configuration/audit history.

Replacement MUST preserve historical ONU records, transfer active assignment deliberately, release/reserve old equipment, and optionally create a stock movement/work order.

### 17.4 Diagnostics

Where supported:

- Online/offline/LOS state and last-down reason.
- Rx/Tx optical levels with vendor units and thresholds.
- Distance, uptime, firmware, and PON statistics.
- Configuration comparison and recent alarms.
- Safe reboot/disable actions with reason and elevated permission.

A diagnostic result MUST state collection time and whether it is cached. Polling frequency MUST avoid overloading OLTs.

### 17.5 Topology and outages

Topology links OLT PON → optional splitters/distribution → ONU → subscriber service. An OLT/PON alarm can identify potentially affected subscribers, create/update an outage, suppress duplicate individual alerts, and attach tickets. Recovery closes affected conditions only after observed stability and according to notification policy.

### 17.6 Maps

Maps display service areas, infrastructure, and assigned subscribers subject to permission. Coordinates are validated. Large datasets use clustering/server-side bounds queries. Public maps MUST NOT expose customer or critical-infrastructure locations.

## 18. Inventory, Procurement, and Field Service

### 18.1 Item master

Items include SKU, name, category, unit, item type, tracking method (quantity/serial), reorder threshold, preferred supplier, cost/price, tax rules, and active state. Categories are tenant-scoped and hierarchical if needed.

### 18.2 Warehouses and stock

- Multiple warehouses/storage locations and technician vans.
- On-hand, reserved, available, in-transit, defective, and returned quantities.
- Every change is a stock movement: receipt, issue, return, transfer, adjustment, installation, sale, or write-off.
- Negative stock is disallowed by default.
- Serial numbers are unique within the defined item/tenant scope and have lifecycle history.
- Adjustments require reason and permission.

### 18.3 Procurement

Minimum procurement flow: supplier → purchase order → receipt → supplier bill/payment linkage where enabled. Partial receipt and returns SHOULD be supported. Inventory accounting treatment—expense on purchase, inventory asset, capitalization—requires accountant-approved configuration.

### 18.4 Equipment assignment

Routers, ONUs, set-top boxes, cables, and other items can be assigned to a subscriber installation, staff member, vehicle, or infrastructure location. Assignment records start/end and condition. Replacement creates linked movements rather than overwriting serial history.

### 18.5 Work orders

Types include installation, repair, relocation, disconnection, survey, and equipment replacement.

Fields: subscriber/service, address, priority, scheduled window, assigned technician/team, checklist, required items, notes, customer contact preference, status, and resolution.

State flow:

```text
draft → scheduled → assigned → en_route → in_progress
      → completed | requires_follow_up | cancelled
```

Completion MAY require photos, customer signature/OTP, installed serials, stock consumption, test results, and notes. Offline/mobile synchronization is a separate feature and MUST NOT be implied by responsive design alone.

## 19. Support Tickets, SLA, and Customer Communications

### 19.1 Ticket model

- Tenant/branch, subscriber/service, requester and contact channel.
- Category, subcategory, priority, severity, department, assignee, and watchers.
- Subject, description, attachments, tags, related outage/device, and source.
- Status, first-response due, resolution due, reopen count, and satisfaction.
- Public replies, internal notes, and system events stored distinctly.

Statuses: new, open, pending customer, pending internal, in progress, resolved, closed, cancelled. Reopening rules and permitted transitions are explicit.

### 19.2 Routing and SLA

Routing rules consider branch, area, category, service type, partner, workload, and business hours. SLA calendars define working days, holidays, timezone, response targets, resolution targets, pause conditions, and escalation.

Breaches generate actionable notifications. Changing SLA policy does not silently rewrite historical due times without an audited recalculation.

### 19.3 Communication templates

Templates use a controlled variable allow-list, locale, channel, and version. Preview uses safe sample data. Missing variables produce validation errors rather than malformed messages.

Notification events include invoice issued, upcoming due, overdue, payment succeeded/failed, service activated, expiring, suspended/reconnected, quota threshold, ticket update, outage/restoration, wallet low, settlement, and security events.

### 19.4 Delivery processing

Each message has recipient, template, rendered-content reference, provider, idempotency key, status, attempts, provider ID, error category, and timestamps. Quiet hours and opt-outs apply by message class; mandatory security/legal messages follow separate rules.

Retries MUST respect provider idempotency and avoid duplicate SMS/email when provider acceptance is uncertain. Delivery receipts update status asynchronously. Content retention respects privacy requirements.

### 19.5 Bulk communication

Audience filters produce a snapshot/preview, estimated recipient/message count, exclusion count, and cost estimate where available. Sending requires permission and confirmation. The job supports throttling, cancellation of unsent items, and per-recipient results.

## 20. Subscriber, Reseller, Staff, and Captive Portals

### 20.1 Subscriber portal

- Secure sign-in, recovery, MFA/verification according to policy.
- Overview of services, current status, expiry, usage, and amount due.
- Invoice list/detail/PDF and payment receipts.
- Online payment and saved payment-method support only through compliant provider integrations.
- Package view, renewal, upgrade/downgrade request or immediate change according to policy.
- Session/usage graphs and quota remaining.
- Ticket creation/reply and outage notices.
- Profile/contact preferences and document upload.
- Notification center and read state.

Subscribers MUST NOT see internal notes, provider secrets, other customers using the same contact, or unrestricted network diagnostics.

### 20.2 Reseller portal

- Owned/descendant subscriber management within assigned packages and scopes.
- Price list and permitted retail pricing.
- Wallet statement/top-up and credit-limit visibility.
- Commission earnings, clawbacks, and settlements.
- Collections, receipts, and due reports.
- Owned tickets/notices and permitted downstream users.

### 20.3 Staff/technician experience

Responsive dashboards prioritize assigned work, expiring customers, collections, failed provisioning, and open tickets based on role. Technicians see only necessary customer information and assigned work-order details.

### 20.4 Captive portal

- Tenant/NAS-specific branding and package eligibility.
- Configurable registration fields and OTP/email verification.
- Existing subscriber login and package renewal.
- New subscriber registration and duplicate handling.
- Server-authoritative package prices and payment creation.
- Post-payment activation with visible pending/failure recovery.
- Terms/privacy consent with version and timestamp.
- Bandwidth/session restrictions for unpaid/expired walled-garden access.
- QR code/short link generation without embedding secrets.

### 20.5 Vouchers and prepaid cards

- Batch generation with package/value, quantity, expiry, prefix, branch, and owner.
- Cryptographically secure random secrets; only protected hashes or appropriately protected redemption data retained.
- Export/print is permissioned and audited.
- States: generated, printed, active, redeemed, expired, disabled.
- Redemption is atomic and one-time, with subscriber/service and timestamp.
- Batch disable/revoke rules distinguish redeemed cards.

## 21. Reports, Dashboards, Analytics, and Exports

### 21.1 Dashboard rules

Every metric MUST have a definition, scope, timezone, refresh time, and drill-down. Current online count MUST show telemetry freshness. Revenue MUST distinguish invoiced revenue, collected cash, and recognized accounting revenue.

### 21.2 Subscriber metrics

- Total, active, registered, disabled, terminated.
- Online, offline, unknown/stale; never infer online solely from active billing state.
- New, churned, reactivated, and net additions.
- Expiring in configurable windows and expired/grace.
- Subscribers by package, area, branch, partner, connection type, and NAS.
- Activation failures and pending provisioning.
- Quota usage and top consumers with privacy/permission control.

### 21.3 Financial metrics

- Invoice totals and balance due.
- Collections by method, cashier, branch, partner, and gateway.
- Receivables aging and overdue trend.
- Net revenue, tax, discounts, refunds, credits, and chargebacks.
- Partner wallet liability and commissions payable.
- Expenses and profit using an approved cost allocation policy.
- ARPU proposal: recognized recurring revenue / average active subscribers for the period; exact inclusions MUST be documented.
- Churn proposal: subscribers terminated during period / subscribers active at period start, with reactivation treatment documented.

### 21.4 Network and support metrics

- Concurrent sessions over time and NAS utilization.
- Authentication failure categories.
- Accounting freshness and stale sessions.
- Provisioning success/retry/failure and time to sync.
- OLT/ONU availability and alarms.
- Ticket volume, first response, resolution, SLA breach, and reopen rate.
- Technician work-order completion and first-time-fix rate.

### 21.5 Report execution

Small interactive queries run against optimized transactional views/indexes. Expensive exports and scheduled reports run in workers. Row security applies during execution. Report snapshots store parameters, timezone, generated-by, data-as-of, and file checksum. Large historical analytics MAY move to a read replica/warehouse after measured need.

## 22. Documents, Notices, Localization, and Configuration

### 22.1 Document management

- Private object storage with generated keys, not public predictable paths.
- Allowed MIME type/extension and size checks; malware scanning where available.
- Document type, owner, expiry, verification state, reviewer, and rejection reason.
- Download uses short-lived authorized URLs or streamed authorization.
- Previews protect against active-content attacks.
- Access and verification actions are audited.

### 22.2 Notices

Target all tenant users, branches, roles, partners, subscribers, areas, packages, or individuals. Notices include title/body, severity, publish/expiry time, locale, acknowledgment requirement, and creator. Audience is resolved under scope and logged without exposing unrelated recipients.

### 22.3 Localization

- Externalize all user-facing strings from the beginning.
- Initial language is TBD; architecture supports pluralization, interpolation, date/number/currency formats, and RTL.
- Template translations have fallback language and version.
- Fiscal/legal terms require review by fluent domain users.

### 22.4 Settings governance

Settings are typed, validated, scoped, and audited. Secret values use a separate secret reference model. Changes affecting billing, numbering, tax, RADIUS, gateways, or tenant isolation MAY require elevated permission, step-up authentication, and restart/reload visibility. Import/export of settings MUST exclude secrets by default.

## 23. Public API, Webhooks, and Third-Party Integrations

### 23.1 API conventions

- Versioned base path such as `/api/v1`.
- JSON with UTF-8, explicit timestamps/currencies, consistent error envelope, and request IDs.
- Cursor pagination for large/changing collections; bounded page sizes.
- Filtering/sorting allow-lists to prevent unbounded or unsafe queries.
- Idempotency-Key required for payment and other retry-sensitive creation endpoints.
- Optimistic concurrency/version fields for resources where lost updates matter.
- OpenAPI specification and generated typed client.
- Rate limits by client, tenant, endpoint cost, and security category.

### 23.2 Error envelope

```json
{
  "error": {
    "code": "VALIDATION_FAILED",
    "message": "One or more fields are invalid.",
    "fields": {"username": "Already exists in this tenant."},
    "request_id": "01..."
  }
}
```

Internal stack traces, SQL, secrets, and provider credentials MUST NOT appear in responses.

### 23.3 API clients and scopes

Clients belong to a tenant or explicitly controlled platform integration. Credentials support creation, rotation, expiry, last-used tracking, IP restrictions where practical, and immediate revocation. Scopes follow the same resource/action conventions as user permissions.

### 23.4 Outgoing webhooks

- Endpoint URL validation and SSRF protections.
- Signing secret, timestamp, event ID, delivery ID, and schema version.
- At-least-once delivery semantics documented; consumers deduplicate by event ID.
- Exponential backoff, maximum attempts, dead-letter, and manual replay.
- Payload contains IDs and safe snapshots, not secrets.
- Subscription allow-list and event filtering.
- Delivery logs retain status/latency without sensitive bodies by default.

### 23.5 Integration framework

Payment, SMS, email, maps, identity verification, router, and OLT providers use configuration-driven adapters. Adapter capabilities, sandbox/live mode, credentials, timeout, retry, and health are visible. Sandbox and live credentials/transactions MUST be clearly separated.

# Part III — Engineering Architecture

## 24. Data Architecture and Entity Catalog

### 24.1 Database conventions

- PostgreSQL is the system of record for business and financial data.
- Table/column names use lowercase `snake_case`; TypeScript code uses its normal conventions.
- Primary keys use sortable UUIDs or an approved equivalent.
- Foreign keys are explicit; cross-tenant composite constraints SHOULD prevent invalid relationships.
- `created_at` and `updated_at` are timezone-aware UTC values.
- Business tables include `tenant_id`; scoped tables include appropriate branch/owner keys.
- Unique constraints encode real invariants, such as provider + provider_event_id.
- Money uses `bigint` minor units plus currency; quantities use explicit precision.
- JSONB is reserved for validated variable attributes/snapshots, not core relational facts.
- Migrations are versioned, reviewed, backward-compatible during rolling deployment, and tested against representative data volume.

### 24.2 Entity catalog

**Identity and organization**

`tenants`, `branches`, `areas`, `area_groups`, `departments`, `users`, `user_memberships`, `roles`, `permissions`, `role_permissions`, `user_role_scopes`, `sessions`, `mfa_methods`, `api_clients`, `invitations`.

**Partners**

`partners`, `partner_hierarchy_closure`, `partner_scopes`, `partner_price_lists`, `partner_price_items`, `partner_documents`, `partner_settings`.

**CRM and service**

`subscribers`, `subscriber_contacts`, `addresses`, `subscriber_custom_values`, `services`, `service_credentials`, `service_status_history`, `service_assignments`, `subscriber_tags`, `notes`, `documents`.

**Catalog and billing**

`packages`, `package_versions`, `service_policies`, `allocation_rules`, `tax_rules`, `fee_rules`, `price_books`, `subscriptions`, `subscription_periods`, `billing_runs`, `billing_run_items`, `invoices`, `invoice_lines`, `invoice_tax_lines`, `credit_notes`, `credit_note_lines`.

**Money and accounting**

`payment_intents`, `payments`, `payment_allocations`, `payment_provider_events`, `refunds`, `payouts`, `accounts`, `journals`, `journal_lines`, `fiscal_periods`, `wallets`, `wallet_holds`, `commission_rules`, `commission_entries`, `settlements`, `settlement_items`, `expenses`, `suppliers`, `supplier_bills`, `reconciliation_items`.

**Network**

`nas_devices`, `nas_groups`, `nas_group_members`, `network_credentials`, `radius_policies`, `radius_policy_versions`, `radius_attribute_templates`, `ip_pools`, `ip_addresses`, `ip_prefixes`, `ip_assignments`, `radius_sessions`, `radius_accounting_events`, `radius_auth_logs`, `network_jobs`, `network_job_attempts`, `desired_network_states`, `observed_network_states`, `router_metrics`.

**FTTH and field**

`olts`, `olt_cards`, `pon_ports`, `splitters`, `onus`, `onu_service_assignments`, `onu_metrics`, `network_alarms`, `outages`, `outage_affected_services`, `work_orders`, `work_order_events`, `work_order_checklists`.

**Inventory**

`inventory_items`, `inventory_categories`, `warehouses`, `stock_balances`, `stock_movements`, `serial_assets`, `purchase_orders`, `purchase_receipts`, `equipment_assignments`.

**Support and communication**

`tickets`, `ticket_comments`, `ticket_events`, `ticket_categories`, `sla_policies`, `business_calendars`, `notification_templates`, `notification_messages`, `notification_delivery_events`, `notices`, `notice_recipients`, `voucher_batches`, `vouchers`.

**System**

`settings`, `feature_entitlements`, `audit_events`, `outbox_events`, `inbox_deduplication`, `jobs`, `job_items`, `webhook_endpoints`, `webhook_deliveries`, `report_runs`, `file_objects`, `data_imports`, `data_import_rows`.

This catalog is a design baseline, not permission to create redundant tables mechanically. The final ERD MUST normalize repeated facts while retaining necessary immutable snapshots.

### 24.3 Key relationships

```text
Tenant 1──* Branch 1──* Service *──1 Subscriber
Tenant 1──* Partner 1──* Subscription 1──* SubscriptionPeriod
Package 1──* PackageVersion 1──* Subscription
Invoice 1──* InvoiceLine
Invoice 1──* PaymentAllocation *──1 Payment
Journal 1──* JournalLine *──1 Account
Service 1──* DesiredNetworkState
NASDevice 1──* RadiusSession *──1 Service
OLT 1──* PONPort 1──* ONU *──1 Service (current assignment)
WorkOrder *──1 Service and *──* StockMovement
```

### 24.4 Ledger integrity

Database design SHOULD include:

- Positive debit/credit minor-unit checks with exactly one side populated per line.
- Journal tenant/currency consistency.
- Unique source-event posting keys to prevent duplicate postings.
- Fiscal-period validation in the posting transaction.
- Denormalized account/tenant keys only where justified and constrained.
- Periodic ledger verification jobs comparing journal sums and cached balances.

### 24.5 RADIUS and telemetry storage

- Keep live session rows separate from immutable/high-volume accounting history.
- Partition accounting and metrics by time, with tenant/NAS indexes chosen from real query plans.
- Batch inserts/upserts and avoid per-packet application API calls.
- Define raw-data retention, aggregate granularity, downsampling, and legal requirements.
- Aggregates must tolerate corrected late records or state their eventual-consistency window.

### 24.6 Transactional outbox and inbox

Business transaction writes its changes and an outbox event in the same database commit. A relay publishes to workers. Consumers maintain deduplication/inbox records. This prevents a committed invoice with no provisioning event and avoids dual-write assumptions.

Events carry ID, tenant, aggregate type/ID, type, schema version, occurred-at, correlation/causation IDs, and safe payload. Event payloads are versioned; consumers MUST tolerate retries.

### 24.7 Indexing and query governance

- Index tenant + common filter/sort combinations based on observed queries.
- Partial indexes for active/due/queued states where beneficial.
- Avoid unbounded `OFFSET` on very large changing datasets; use cursor pagination.
- Every migration with a new large-table index defines concurrent/online deployment behavior.
- Slow-query reviews and query plans are release artifacts for critical reports.
- No user-controlled raw SQL or unrestricted column names.

### 24.8 Data retention proposal

Final values require legal/business approval.

| Data | Proposed handling |
|---|---|
| Posted financial records | Retain according to jurisdiction; often several years |
| Audit/security events | Hot searchable period plus protected archive |
| Raw RADIUS interim events | Short hot retention; aggregate for longer trends |
| Closed sessions | Longer partitioned retention than raw interim packets |
| Router/ONU metrics | High-resolution short term, downsampled long term |
| Notification content | Minimum necessary retention; metadata may be longer |
| Exports/import uploads | Short automatic expiry unless compliance requires otherwise |
| Documents | Retain while active plus approved post-termination period |

## 25. Backend Architecture and Background Processing

### 25.1 Proposed repository layout

```text
apps/
  web/                 Next.js browser application
  api/                 NestJS HTTP API and WebSocket gateways
  worker/              Billing, notification, integration, and report consumers
  scheduler/           Distributed-lock-aware scheduled-job enqueueing
  network-agent/       Optional later private-network connector
packages/
  domain/              Shared pure types and domain rules where appropriate
  database/            Schema, migrations, data access, transaction helpers
  ui/                  Original design-system components
  integrations/        Typed adapter contracts and shared provider utilities
  config/              Validated environment/configuration helpers
  testing/             Test builders, fixtures, contract helpers
infra/
  systemd/             Native Linux service units (no container runtime)
  installer/           Linux-only install/upgrade scripts for self-hosted deployments
  deployment/          Production deployment assets
  radius/              Reviewed FreeRADIUS configuration/templates
docs/
  architecture/        ADRs, diagrams, runbooks, API and data documentation
```

Exact boundaries MAY be simplified at implementation time, but business logic MUST NOT be scattered across controllers and React components.

### 25.2 Backend modules

Identity, tenancy, organization, authorization, partners, subscribers, catalog, subscriptions, billing, payments, accounting, commissions, network, RADIUS administration, FTTH, inventory, field service, tickets, notifications, reports, files, integrations, audit, and system administration.

Each module owns its application commands/queries, domain rules, persistence, events, permissions, tests, and documentation. Cross-module calls use explicit application interfaces/events rather than reaching casually into another module's tables.

### 25.3 TypeScript and Rust responsibility boundary

The NestJS modular monolith owns identity, tenancy, CRM, packages, subscriptions, billing, payments, accounting, wallets, commissions, support, reporting, authorization, and authoritative audit intent. These financial and commercial rules MUST NOT be reimplemented independently in Rust.

Rust network services own explicitly assigned network workloads: private-network agents, router/OLT connectors, authenticated device sessions, high-concurrency polling/provisioning, and accounting processing only when benchmarks justify moving a specific workload. FreeRADIUS remains the AAA server; this project does not write a replacement RADIUS protocol stack.

TypeScript and Rust communicate through versioned job/command and result/event envelopes over an authenticated durable channel. Envelopes contain tenant, actor/initiator, request/correlation/causation IDs, idempotency key, desired-state version, expiry, and safe resource references. Rust never trusts client-supplied tenant scope or performs unaudited privileged actions. It reports attempts and observed device outcomes; the business backend validates and records authoritative state transitions.

The network-agent protocol MUST define agent enrollment/rotation, TLS and peer authentication, schema compatibility, heartbeat, backpressure, bounded queues, reconnect behavior, replay/deduplication, timeout, remote-upgrade policy, and audit forwarding during temporary cloud disconnection. Financial truth remains in PostgreSQL and no router acknowledgement is treated as a financial commit.

### 25.4 Request flow

1. Reverse proxy handles TLS and baseline request limits.
2. API assigns request/correlation ID.
3. Authentication validates session/token.
4. Tenant resolver validates active membership and environment.
5. Authorization checks action and resource scope.
6. DTO/schema validation rejects unknown or malformed input.
7. Application service executes domain rules and transactions.
8. Outbox records asynchronous side effects.
9. Response uses a consistent serializer and data-redaction policy.
10. Audit/metrics/logs record appropriate metadata without secrets.

### 25.5 Background jobs

Common envelope: job ID, type, tenant, aggregate, idempotency key, actor/event source, attempts, max attempts, available-at, timeout, correlation ID, and safe payload reference.

Queues SHOULD be separated by workload and safety needs:

- `billing`
- `payments`
- `provisioning`
- `radius-coa`
- `network-polling`
- `notifications`
- `imports-exports`
- `reports`
- `webhooks`
- `maintenance`

Retry only transient failures. Permanent validation/authorization failures require intervention. Backoff includes jitter. Concurrency is bounded per tenant/provider/NAS to avoid overload. Long jobs checkpoint and expose item-level outcomes.

### 25.6 Scheduler

- Scheduler enqueues due work; it does not perform all work itself.
- Distributed locks prevent duplicate schedulers from repeatedly enqueueing the same window.
- Domain uniqueness remains the final protection.
- Missed-run behavior is explicit: catch up once, process all eligible periods, or alert.
- Tenant timezone and DST tests are mandatory.
- Clock skew is monitored.

### 25.7 Idempotency and concurrency

- Payment webhooks deduplicate provider events and internal business effects.
- Billing period uniqueness prevents duplicate recurring invoices.
- Provisioning uses desired-state version and object-specific serialization.
- Wallet debit uses atomic conditional updates/holds, not read-then-write balance checks.
- Optimistic locking protects editable records from silent lost updates.
- Database transaction isolation level is chosen deliberately for ledger and inventory operations.

### 25.8 File processing

Uploads go to quarantine/private storage before validation. File type, size, checksum, owner, and scan status are recorded. Processing workers use resource limits. Downloads require fresh authorization. Spreadsheet formula injection is prevented in CSV exports by neutralizing dangerous cell prefixes where appropriate.

### 25.9 Real-time updates

WebSockets/SSE MAY publish dashboard changes, job progress, session updates, and ticket notifications. Every connection is authenticated and tenant/scope authorized at subscription time. A client MUST NOT subscribe to an arbitrary tenant channel. Real-time messages are hints/patches; critical data remains retrievable through authoritative API queries.

## 26. Frontend Architecture and Design System

### 26.1 Frontend responsibilities

- Server-driven authentication and authorization context.
- Typed API client generated from OpenAPI.
- Route-level code splitting and accessible loading/error boundaries.
- Server-state cache with explicit invalidation; no duplicated global store for every value.
- URL-backed list filters/pagination so views are shareable and restorable.
- Schema-validated forms and consistent server-error mapping.
- Internationalization and timezone-safe date handling.

### 26.2 Design-system primitives

App shell, navigation, context switcher, buttons, inputs, selects, comboboxes, date/time controls, currency input, tables, cards, tabs, drawers, dialogs, alerts, badges, progress, skeletons, empty states, charts, file upload, timeline, and command/search palette.

Each component requires states for default, hover, focus, disabled, loading, error, and read-only where relevant. Status badges include text/icon, not color alone.

### 26.3 UX safety patterns

- Financial totals display currency and rounding clearly.
- Service/network state includes last-observed timestamp.
- Async actions link to job detail and can be revisited after navigation.
- A failed payment/provisioning action cannot be represented by a generic success toast.
- Destructive dialogs name the affected object and consequence.
- Large exports contain a warning that data is confidential.
- Secrets use copy/reveal controls only when explicitly permitted and audited.

### 26.4 Browser quality targets

Core workflows SHOULD support current supported versions of major evergreen browsers. Performance budgets for JavaScript, largest contentful paint, and interaction responsiveness are agreed after initial screens; heavy charts/tables are lazy-loaded and paginated/virtualized appropriately.

## 27. Security, Privacy, and Compliance

### 27.1 Threat-model areas

- Cross-tenant and cross-branch data access.
- Privilege escalation through role, partner, impersonation, or API scopes.
- Credential/session theft and OTP abuse.
- Malicious imports, documents, formula injection, and stored XSS.
- SSRF through webhooks, router URLs, maps, and provider callbacks.
- Payment forgery/replay and amount/currency substitution.
- RADIUS/NAS spoofing and management-credential compromise.
- Router/OLT command injection and unsafe arbitrary configuration.
- Denial of service through accounting floods, exports, or login attempts.
- Sensitive data in logs, support tools, backups, and generated reports.

Threat models MUST be reviewed for foundation, payments, network connectors, public portals, and each new high-risk integration.

### 27.2 Secure development controls

- Dependency lockfiles, automated vulnerability scanning, and update policy.
- Secret scanning in CI and no real secrets in repository fixtures.
- Static analysis, linting, type checks, and security-focused tests.
- Parameterized database access and output encoding.
- CSRF protection for cookie-based mutating requests as applicable.
- Strict Content Security Policy and safe file preview handling.
- TLS for public traffic and secure private management paths.
- Security headers, frame restrictions, and controlled CORS.
- Generic login/reset responses to reduce account enumeration.
- Security contact and vulnerability-response process before public launch.

### 27.3 Credential handling

Application secrets come from environment/secret management, not source control. Router, NAS, gateway, SMS, SMTP, and OLT credentials are encrypted with separated key management where feasible. Logs redact authorization headers, cookies, passwords, tokens, full webhook payloads, RADIUS secrets, and sensitive subscriber authentication material.

### 27.4 Privacy

- Record data-controller/processor responsibilities for SaaS deployments.
- Collect only necessary subscriber data.
- Provide configurable consent and notice text where required.
- Support retention, export, correction, and approved anonymization workflows.
- Restrict identity documents and precise location access.
- Define subprocessors and cross-border hosting implications with legal stakeholders.

### 27.5 Pre-production security validation

- Automated tenant-isolation and authorization suite passes.
- Payment signature/replay tests pass.
- Dependency, secret, and configuration scans reviewed (no container images exist to scan — C-22).
- External penetration test SHOULD occur before broad production rollout.
- Backup files and object storage access are tested for unauthorized exposure.
- Default credentials are prohibited; bootstrap secrets are rotated.

## 28. Performance, Availability, Backup, and Disaster Recovery

### 28.1 Capacity inputs to finalize

- Number of ISPs, branches, staff, partners, and subscribers.
- Services per subscriber and concurrent sessions.
- RADIUS interim interval, starts/stops per second, and retransmission factor.
- Billing run size and invoice generation window.
- Online portal traffic and export/report sizes.
- Network metric poll counts and OLT/ONU totals.
- Raw/aggregate retention periods.

The system MUST be benchmarked against an agreed workload. “Unlimited subscribers” is not an engineering target.

### 28.2 Proposed service objectives

Initial objectives, subject to deployment approval:

- 99.9% monthly control-plane availability for standard SaaS production.
- RPO ≤ 15 minutes for core PostgreSQL data using PITR-capable backups.
- RTO ≤ 4 hours for standard disaster recovery; lower values require richer infrastructure.
- Queue recovery without duplicate financial effects after process restart.
- Graceful read-only/degraded behavior where safe during noncritical dependency failure.

Local RADIUS survivability and broadband availability require separate network architecture objectives; control-plane uptime alone is insufficient.

### 28.3 Performance practices

- Bounded queries, pagination, connection pools, timeouts, and payload sizes.
- Cache only safe tenant-scoped data with explicit invalidation.
- Async heavy work and isolated worker concurrency.
- Partition/aggregate high-volume telemetry.
- Load tests include realistic distributions and hot tenants, not only uniform synthetic traffic.
- Performance regressions on critical queries are investigated before release.

### 28.4 Backup

- Automated full/base backups plus continuous WAL archiving or equivalent PITR.
- Encrypted backup storage in a separate failure/security domain.
- Object-storage versioning/replication as appropriate.
- Configuration/RADIUS/secret-recovery procedure documented without exposing keys.
- Backup monitoring alerts on missed/failed jobs and unusual size changes.
- Regular restoration drills measure actual RPO/RTO and validate application login, ledger balance, and recent records.

### 28.5 Disaster recovery

Runbooks cover complete host loss, database corruption, accidental deletion, leaked credentials, Redis loss, provider outage, region outage, and bad deployment. Redis queues SHOULD be reconstructible or persisted appropriately; financial truth remains in PostgreSQL. Recovery priorities are identity/database, RADIUS dependency, billing/payment integrity, network workers, portals, then noncritical analytics.

## 29. Observability and System Administration

### 29.1 Logging

Structured logs include timestamp, level, service, environment, release, request/job/correlation ID, tenant hash/ID where permitted, operation, duration, result, and safe error code. No secrets or full sensitive payloads. Log levels are consistent and production debug logging is time-limited.

### 29.2 Metrics

- HTTP rate, errors, latency, and payload/connection saturation.
- Database connections, slow queries, locks, replication, storage, and backup state.
- Queue depth, oldest age, throughput, retries, and dead letters.
- Billing due/generated/failed counts.
- Payment pending/mismatch/webhook failure counts.
- Provisioning latency/failure and NAS-specific errors.
- RADIUS authentication/accounting health and session freshness.
- Notification bounce/failure and provider latency.
- WebSocket connections and real-time publishing failures.

### 29.3 Tracing

Trace API request → domain transaction → outbox → worker → external provider where practical. External calls use correlation metadata when supported. Sampling retains errors and slow operations without collecting sensitive payloads.

### 29.4 Alerting

Alerts must be actionable and linked to runbooks. Critical examples: database unavailable, backup overdue, ledger invariant failure, payment reconciliation mismatch spike, RADIUS unavailable, queue dead-letter spike, widespread provisioning failure, certificate expiry, and storage exhaustion.

### 29.5 Admin diagnostics

Authorized operators can view service versions, migration status, queue summaries, integration health, recent failed jobs, backup status, and configuration validation. Diagnostics MUST NOT expose raw credentials. Dangerous remediation actions require separate permission and audit.

## 30. Testing and Quality-Assurance Strategy

### 30.1 Test pyramid

- **Unit:** pure billing, tax, proration, commission, state-transition, quota, and policy rules.
- **Database integration:** constraints, transactions, locking, RLS, ledger, idempotency, and migrations.
- **API integration:** authentication, scopes, validation, errors, pagination, and concurrency.
- **Contract:** provider adapters, OpenAPI compatibility, event schemas, webhook signatures.
- **End-to-end:** browser workflows with Playwright across roles and portals.
- **Network lab:** real FreeRADIUS, `radtest`/simulated NAS, and supported lab routers/OLTs.
- **Nonfunctional:** load, soak, failover, restore, accessibility, and security tests.

### 30.2 Mandatory financial invariants

1. Every journal balances.
2. Repeating a webhook does not create another payment/allocation/journal.
3. Invoice paid totals never exceed allowed allocation without an explicit credit workflow.
4. Refund total cannot exceed permitted original amount.
5. Wallet available/held/liability values reconcile with source entries.
6. A billing retry cannot generate duplicate charges or extend service twice.
7. Reversals net to the intended effect while preserving both original and reversal.
8. Closed-period entries cannot be changed by ordinary operations.
9. Concurrent debits cannot exceed wallet funds plus approved credit.
10. Financial reports agree with drill-down source journals.

### 30.3 Mandatory tenant tests

For every resource family, attempt read/list/search/export/write using another tenant's ID, another branch's ID, an unrelated partner's ID, a forged WebSocket channel, a reused API token, and a delayed export download. All MUST be denied or scoped correctly. Background jobs MUST re-establish tenant scope from trusted job data.

### 30.4 Network tests

- Valid/invalid/expired/suspended/quota-exceeded authentication.
- Duplicate Start/Interim/Stop and out-of-order Stop.
- Counter rollover, missing interim, stale sessions, and NAS restart.
- CoA success, refusal, timeout, retry, and duplicate command.
- Router offline during suspension/payment/reconnection.
- Drifted remote configuration and safe reconciliation.
- Partial bulk provisioning with item-level results.
- Real lab acceptance per supported vendor/model/firmware before marking it supported.

### 30.5 Billing calendar tests

Include leap years, month ends, DST transitions, fixed-date expiry, timezones, backdated imports, grace boundaries, immediate/next-cycle package change, and scheduler downtime/catch-up. Golden examples MUST be approved by business stakeholders.

### 30.6 End-to-end release scenarios

- Create tenant → branch → role → staff → package → NAS.
- Register subscriber → invoice → payment → RADIUS login → usage visible.
- Renewal success and insufficient-funds path.
- Overdue → reminder → grace → suspension → payment → reconnection.
- Partner top-up → subscriber sale → commission/wallet statement → settlement.
- Subscriber portal payment and ticket workflow.
- ONU discovery/map/provision/replace for the supported lab model.
- Import mixed valid/invalid rows and retry only failures.
- Backup restore into an isolated environment and verify key invariants.

### 30.7 Test data

Factories generate isolated tenants and deterministic money/time fixtures. Production personal data MUST NOT be copied into development. Large synthetic data generators support realistic subscriber, session, invoice, and accounting volumes.

## 31. Environments, CI/CD, and Release Engineering

### 31.1 Environments

- Local development with seeded demo tenant and simulated providers (developer machine may be Windows with native PostgreSQL/Redis builds; no Docker).
- CI ephemeral test services on **Linux runners only** — all automated testing executes on Linux (C-22).
- Shared development for integration work.
- Staging with production-like topology and sanitized/synthetic data (**Linux-only**).
- Network lab for supported hardware/firmware.
- Production with separate credentials, storage, keys, and observability (**Linux-only**).

All testing and deployment targets are Linux (Ubuntu LTS). Windows is a local interactive development convenience only; nothing ships from or runs on Windows in CI, staging, or production.

Live payment/SMS/router credentials MUST NOT be shared with development or CI.

### 31.2 CI pipeline

1. Install locked dependencies.
2. Lint, format-check, type-check, and validate generated artifacts.
3. Unit and integration tests with real PostgreSQL/Redis where needed.
4. Build web/API/worker and deployment images.
5. OpenAPI/event/schema compatibility checks.
6. Dependency, secret, and configuration scans (no container images — C-22).
7. E2E smoke tests and migration test from prior release.
8. Publish signed/traceable release artifacts after approval.

### 31.3 Deployment strategy

- Run backward-compatible expand migrations before application rollout.
- Deploy workers/API/web with health checks and controlled rollout.
- Pause/resume queues safely where migration semantics require it.
- Run contract/destructive migrations only after compatibility window and backup.
- Smoke-test identity, billing read, payment webhook health, RADIUS dependency, and workers.
- Rollback application when safe; never assume destructive database rollback is possible.

### 31.4 Release versioning

Use semantic versioning for application/API packages and explicit schema migration versions. Release notes list new capabilities, fixes, migration duration/risk, configuration changes, provider support, deprecations, and known issues. Tenant-visible changes SHOULD include user documentation.

# Part IV — Delivery and Operations Plan

## 32. Data Migration and Cutover

### 32.1 Migration principles

- Never mutate the source system during initial discovery/extraction.
- Preserve source IDs in a migration mapping table.
- Separate extraction, transformation, validation, rehearsal, and final delta load.
- Financial opening balances require an accountant-approved approach.
- Every imported batch has counts, sums, errors, warnings, and reconciliation totals.
- Credentials and secrets are migrated only through a specifically approved secure process.
- Source timestamps, timezone assumptions, deleted records, and duplicates are documented.

### 32.2 Discovery inventory

Identify source versions, database engines/schemas, custom modifications, subscriber/service states, packages, pricing, partner hierarchy, wallets, invoices/payments, ledger reliability, RADIUS tables, NAS configuration, sessions, documents, inventory, and tickets. Determine which history is required versus optional.

### 32.3 Mapping rules

Each source field receives: target field, transformation, default, validation, required/optional status, personal-data classification, and rejection rule. Unclear statuses are quarantined rather than silently converted to active/paid.

Partner cycles, duplicate usernames, invalid dates, negative balances, unbalanced invoices, overlapping IP assignments, and orphan records require exception reports before cutover.

### 32.4 Financial migration options

**Full history:** migrate fiscal documents and journals after proving consistency and balancing. Highest effort and best drill-down continuity.

**Opening balances plus recent history:** import detailed current customers/services/open receivables/wallet liabilities and summarize older history. Requires approved opening journal and archive access.

**Operational only:** migrate customers/services and opening dues only. Lowest complexity but limited historical reporting.

The chosen approach MUST prevent double billing, double renewal, duplicate RADIUS credentials, and incorrect partner commissions.

### 32.5 Rehearsal acceptance

- Row counts and monetary sums reconcile by tenant/branch.
- Active services and expiry dates match approved source reports.
- Wallet and outstanding balances reconcile.
- RADIUS test users authenticate with intended policy.
- No cross-tenant mappings or orphan financial records.
- Document counts/checksums match where migrated.
- Import duration fits the cutover window.
- Re-running the migration is idempotent or uses a clean rebuilt target.

### 32.6 Cutover runbook

1. Announce maintenance and freeze windows.
2. Take final source backup and verify restore/access.
3. Pause source billing, provisioning, payment callbacks, and writes as required.
4. Extract final delta and load using approved mappings.
5. Run automated reconciliation and smoke tests.
6. Switch RADIUS/payment/webhook/router endpoints in controlled order.
7. Enable target workers gradually and monitor queues.
8. Obtain business/network/finance sign-off.
9. Keep source read-only for the agreed rollback/reference period.
10. Roll back only using predefined criteria; never allow uncontrolled writes to both systems.

## 33. Implementation Phases and Delivery Gates

Time estimates SHOULD be produced only after screenshots, final launch scope, team size, and hardware access are known. Phases below describe dependencies and exit criteria rather than unreliable calendar promises.

### Phase 0 — Discovery, specification, and experience prototype

**Work**

- Review labelled Pro/Ultra screenshots and stakeholder explanations.
- Interview owner, finance, sales/cashier, network, support, reseller, and technician representatives.
- Complete feature matrix and select launch priorities.
- Confirm tenant/partner model, financial policies, billing examples, and jurisdiction.
- Confirm deployment, scale, providers, router/OLT inventory, and migration sources.
- Produce sitemap, low/high-fidelity critical workflows, architecture diagrams, ERD, and ADRs.
- Define service objectives, test strategy, release environments, and acceptance owners.

**Deliverables**

Approved baseline specification, traceability matrix, clickable prototype for core flows, domain glossary, financial rulebook, network integration matrix, data-migration assessment, and phased estimate.

**Exit gate**

No unresolved P0 ambiguity in tenancy, money, billing periods, reseller model, launch hardware, or deployment. Open non-launch items have owners and due decisions.

### Phase 1 — Production foundation

**Work**

- Repository, development environment, CI, coding standards, configuration validation.
- Design-system foundation and responsive app shell.
- Identity, sessions, MFA, tenant membership, organizations, branches, areas, departments.
- RBAC/scopes, role templates, audit, file storage, notifications foundation.
- API conventions, OpenAPI generation, error handling, logging, metrics, health checks.
- Outbox/inbox, worker framework, scheduler locks, job dashboard.
- Backup automation and initial restore drill.

**Exit gate**

Cross-tenant tests pass; admin can create an isolated ISP and scoped staff; audited login/RBAC works; background jobs survive retry/restart; backup restoration is demonstrated.

### Phase 2 — CRM and service catalog

**Work**

- Subscriber/address/documents/custom fields and 360° profile foundation.
- Service model, package/version/pricing/policy administration.
- Activation/renewal/termination lifecycle without claiming router success.
- Imports/exports, saved views, bulk-action framework.
- Areas, partners' basic ownership, searchable history.

**Exit gate**

End-to-end subscriber creation and service lifecycle works with permissions, idempotency, import errors, bulk previews, and audit history. Package changes preserve historical snapshots.

### Phase 3 — Billing, payments, and financial core

**Work**

- Subscription scheduler, billing runs, proration, invoices, credit notes, receipts.
- Manual/online payment intents, provider webhook framework, first approved gateway.
- Double-entry accounts/journals/fiscal periods and invoice/payment postings.
- Receivables, collections, basic P&L/balance/trial balance, reconciliation dashboard.
- Auto-renewal, grace/dunning, notification events.
- Partner wallets and approved initial commercial model.

**Exit gate**

All financial invariants pass under retries/concurrency; approved golden billing examples pass; accountant/business UAT signs off reports; payment sandbox handles success, duplicate, delayed, failed, refund, and mismatch cases.

### Phase 4 — RADIUS and initial router release

**Work**

- FreeRADIUS SQL integration, NAS/groups/policies, authentication/accounting.
- Live/historical sessions, quotas, auth logs, stale-session handling.
- MikroTik adapter, CoA/Disconnect, service policy sync, health/metrics.
- IP pools/assignments and required IPv4/IPv6 behavior.
- Automated suspension/reconnection and desired/observed reconciliation.
- Subscriber portal service/usage/invoice/payment essentials.

**Exit gate**

Lab tests prove paid subscriber activation, renewal, expiry, suspension, payment reconnection, duplicate accounting, router downtime recovery, and session accuracy. Load benchmark meets agreed initial target.

**First operational release candidate:** Phases 1–4 plus essential support/notification/migration operations.

### Phase 5 — Partner, support, and self-service expansion

**Work**

- Complete partner hierarchy, price assignment, commissions/clawbacks, settlements.
- Reseller portal and advanced wallet/credit workflows.
- Tickets, SLA, departments, routing, outage relationships.
- SMS/email provider expansion, notices, bulk communication.
- Captive portal, vouchers/prepaid cards, additional payment gateways.
- Expanded report catalog and scheduled exports.

**Exit gate**

Partner finance reconciles; scope tests cover descendants; SLA and message retries are verified; self-service cannot bypass price/tenant rules.

### Phase 6 — FTTH, inventory, and field operations

**Work**

- First OLT vendor adapter and hardware capability matrix.
- OLT/PON/ONU discovery, mapping, diagnostics, alarms, topology, outages.
- Inventory, serial assets, warehouses, suppliers, procurement basics.
- Work orders, technician workflows, equipment assignment/consumption.

**Exit gate**

Supported OLT operations pass on real lab hardware; failed polling/commands are safe; stock and serial histories reconcile; installation workflow completes with service/equipment linkage.

### Phase 7 — Enterprise coverage and hardening

**Work**

- Additional approved router/OLT adapters and RADIUS dictionaries.
- Advanced accounting/procurement, custom reports, localization, white-label options.
- Public API/webhooks, migration tools, optional network agent.
- Scale optimization, soak tests, DR exercise, accessibility audit, penetration test remediation.
- User/admin/developer documentation and training.

**Exit gate**

Feature matrix has no unapproved launch gaps; all P0/P1 defects resolved; security, restore, load, migration, and operational UAT signed off.

### Phase 8 — Continuous improvement

Prioritize based on measured use: advanced analytics/warehouse, mobile offline field app, additional vendors/regions, marketplace integrations, more granular SaaS billing, and local edge survivability. These are separate roadmap items, not hidden launch commitments.

## 34. Team Structure, Estimation, and Change Control

### 34.1 Required responsibilities

One person MAY hold several roles in a small team, but each responsibility needs an owner:

- Product owner/business decision-maker.
- ISP operations domain expert.
- Finance/accounting reviewer.
- Network/RADIUS engineer.
- FTTH/vendor integration engineer when that phase begins.
- Tech lead/backend engineers.
- Frontend engineer/design-system owner.
- UX/product designer.
- QA automation and acceptance coordinator.
- DevOps/security/operations owner.
- Migration/data specialist.

### 34.2 Estimation method

Estimate only after Phase 0 using vertical slices. Each slice includes UX, backend, persistence, permissions, audit, async failure handling, tests, documentation, migration, and deployment. Integration estimates include lab-hardware access and provider approval lead time.

Track:

- Completed accepted slices, not screen count.
- Rework caused by undecided business rules.
- Defect escape rate and automation coverage of invariants.
- External blockers such as gateway credentials or OLT availability.
- Remaining scope by priority and dependency.

### 34.3 Change control

A change request records requirement ID, reason, requested release, affected workflows/data/security, migration impact, test impact, effort, and disposition. Approved changes update this plan, feature matrix, ERD/API artifacts, and acceptance tests together.

## 35. Training, Documentation, Support, and Operations Handover

### 35.1 Documentation set

- Quick start and installation guide.
- Tenant/branch initial setup checklist.
- Role-specific user guides with screenshots of the original UI.
- Billing/tax/proration/partner financial rulebook.
- NAS/FreeRADIUS/MikroTik/OLT onboarding guides.
- Payment/SMS/SMTP integration guides and webhook troubleshooting.
- Migration guide and reconciliation workbook/report.
- API/OpenAPI and outgoing-webhook guide.
- Backup/restore, disaster recovery, incident, and upgrade runbooks.
- Security/privacy/data-retention guide.
- Release notes and known limitations.

### 35.2 Training

Separate hands-on sessions for owners, finance/cashiers, sales, network admins, support, partners, and technicians. Use a sandbox with representative scenarios and require each operator to complete normal and failure-recovery tasks.

### 35.3 Support readiness

- In-app correlation/job IDs that customers can safely share.
- Tenant/environment/release information in support diagnostics.
- Defined severity levels, escalation, response targets, and on-call ownership.
- Known-error database and status communication.
- No support request should require customers to send production passwords.

## 36. Risk Register and Mitigations

| Risk | Impact | Mitigation |
|---|---|---|
| Undocumented reference behavior | Rework and parity disputes | Screenshot matrix, workflow UAT, explicit disposition |
| Scope attempts to include everything at once | Delayed unreliable launch | Vertical releases and dependency gates |
| Weak tenant isolation | Severe data breach | Tenant keys, RLS, scoped tests, security review |
| Balance-only accounting | Unreconcilable money | Double-entry ledger and invariant tests |
| Duplicate billing/webhooks | Customer loss and financial errors | Idempotency, uniqueness, outbox/inbox |
| Router command assumed successful | CRM/network mismatch | Desired/observed state and reconciliation |
| RADIUS overload | Broadband outages | Direct optimized AAA path, benchmarks, capacity alerts |
| Unsupported vendor claimed | Failed deployment | Explicit model/firmware support matrix and lab sign-off |
| Partner hierarchy complexity | Incorrect commissions | Versioned rules, hierarchy snapshots, golden examples |
| Provider outage | Payments/messages stuck | Adapters, retries, reconciliation, manual recovery |
| Bad migration | Duplicate billing/access | Rehearsals, source mappings, reconciliation, freeze/runbook |
| Data growth | Slow CRM/accounting | Partitioning, aggregation, retention, load tests |
| Backup never restored | Unrecoverable outage | Scheduled restore drills and measured RPO/RTO |
| Secrets leaked in logs/UI | Network/payment compromise | Secret references, redaction, scanning, least privilege |
| Excessive configurability | Support burden and defects | Sensible defaults, validated settings, deferred edge cases |
| Key-person dependency | Delivery/operations risk | ADRs, runbooks, reviews, cross-training |

## 37. Global Definition of Done and Release Acceptance

A feature is done only when:

1. Requirement and acceptance IDs are linked.
2. UX loading, empty, error, permission, mobile, and success states are implemented.
3. Server-side validation and tenant/resource authorization are enforced.
4. Financial/network side effects are idempotent and observable.
5. Audit events and sensitive-data redaction are correct.
6. Unit/integration/E2E tests appropriate to risk pass in CI.
7. Relevant concurrency, retry, and failure scenarios are tested.
8. API/OpenAPI/event/database documentation is updated.
9. Migrations and rollback/forward-recovery behavior are tested.
10. Metrics/logs/alerts and support diagnostics exist for operational risk.
11. Accessibility and responsive checks pass for primary workflows.
12. Product/domain owner accepts the vertical slice.

Production release additionally requires:

- No open P0 and no unaccepted P1 defects.
- Staging upgrade from previous production version tested.
- Backup and restore evidence current.
- Security scans reviewed and high-risk findings resolved.
- Payment/network provider production checklists complete.
- Support, runbooks, and rollback/forward-recovery owners identified.
- Migration/cutover sign-off where applicable.

# Part V — Decision and Discovery Register

## 38. Decisions, Open Questions, and Discovery Checklist

### 38.1 Product and commercial decisions

| ID | Decision required | Proposed default |
|---|---|---|
| D-001 | Final product name and domain | Working name until branding workshop |
| D-002 | SaaS, self-hosted, hybrid, or all | Confirmed SaaS and self-hosted on one shared codebase; hybrid agent design follows network requirements |
| D-003 | Initial country/legal jurisdiction | TBD |
| D-004 | Default and additional currencies | One base currency per tenant initially |
| D-005 | Languages and RTL at launch | Externalized strings; initial language TBD |
| D-006 | Modules required at launch | Phases 1–4 plus essential support |
| D-007 | SaaS subscription/license billing for ISPs themselves | Confirmed phased implementation: entitlements first, measurement/plans second, automated vendor billing later |
| D-008 | White-label/reseller branding depth | Tenant branding first |

### 38.2 Finance decisions

| ID | Decision required | Why it matters |
|---|---|---|
| F-001 | Accountant-approved chart of accounts | Controls postings and reports |
| F-002 | Revenue recognition and prepaid treatment | Prevents misleading profit/revenue |
| F-003 | Tax components, inclusive/exclusive prices, rounding | Determines invoice correctness |
| F-004 | Proration convention and examples | Required for upgrades/fixed dates |
| F-005 | Partner wholesale/commission/hybrid model | Determines pricing, ledger, and portal |
| F-006 | Wallet overdraft/credit and withdrawal rules | Controls financial exposure |
| F-007 | Deposit/unapplied-credit handling | Required for balances/refunds |
| F-008 | Fiscal period and reversal policy | Controls historical corrections |
| F-009 | Full-history or opening-balance migration | Determines effort and continuity |
| F-010 | Initial payment providers and settlement reports | Controls adapters/reconciliation |

### 38.3 Network and operations decisions

| ID | Decision required | Why it matters |
|---|---|---|
| N-001 | PPPoE/Hotspot/static-IP launch mix | Defines service workflows |
| N-002 | MikroTik RouterOS versions and lab units | Determines verified connector |
| N-003 | Other NAS vendors/models/firmware | Prevents unsupported claims |
| N-004 | IPv6 and prefix-delegation requirements | Affects IPAM/policies |
| N-005 | Interim accounting interval and session scale | Sizes ingestion/storage |
| N-006 | RADIUS hosting/private connectivity | Determines availability/security |
| N-007 | OLT vendor/model/firmware and management protocol | Required for FTTH adapter |
| N-008 | Monitoring/NMS integration versus native features | Prevents duplicate systems |
| N-009 | Cloud loss/local survivability requirement | Determines hybrid edge design |

### 38.4 Scale, compliance, and business-input checklist

Provide:

- Approximate tenants, branches, staff, partners, subscribers, and services now and at two years.
- Peak concurrent sessions, interim interval, and expected sessions growth.
- Required raw session/usage retention and financial retention.
- Target availability, acceptable recovery time, and acceptable data loss.
- Tax invoice samples, receipts, partner statements, and approved accounting examples.
- Payment/SMS/email providers and sandbox availability.
- Installation/field workflow and stock/serial requirements.
- Support SLA/business hours and notification language/templates.
- Migration source, required historical depth, and cutover constraints.

### 38.5 Screenshot and workflow checklist

Label each image with product, version, portal, screen, and workflow. Redact customer data and credentials.

1. Login, MFA/OTP if any, dashboard, navigation, and context switching.
2. ISP/branch/area/department/user/role and every permission example relevant to launch.
3. Reseller/sub-reseller/retailer creation, profile, package assignment, balance, price, and reports.
4. Subscriber list filters, add/edit, service settings, activation, renewal, migration, mass actions, import/export.
5. Subscriber profile tabs, logs, graphs, documents, notes, invoices, payments, ledger, tickets, and network actions.
6. Package, fixed expiry, quotas, policy, allocation, tax/fee, price assignment, and expiry behavior.
7. Invoice/manual invoice/POS/PDF, payment/receipt, reversal, expenses, cash flow, due/profit reports.
8. Wallet top-up/withdrawal, commissions, settlement, and partner statements.
9. NAS/NAS group/IP pool/RADIUS policy/MikroTik setup/session/CoA/usage/auth logs.
10. OLT/ONU list/add/map/diagnostics/troubleshooting and topology.
11. Inventory/suppliers/storage/vouchers/prepaid cards.
12. Ticket/category/status/SLA or department workflows and notices.
13. Subscriber, partner, staff, and captive portals on desktop/mobile.
14. SMS/email/payment settings and delivery/provider reports.
15. General/software/subscriber/user/localization/API/backup settings.

For each important screen, also explain who uses it, when, mandatory fields, expected result, failure behavior, and what should be improved.

## 39. Appendices

### Appendix A — Core state machines

**Service**

```text
draft → pending_provisioning → active ⇄ grace
                              active → suspended → active
                              active/grace/suspended → expired → active (renewal)
                              any nonterminal state → terminated
provisioning failure → pending_provisioning (retry) or failed (intervention)
```

Only defined commands cause transitions. Connection telemetry does not directly alter this machine.

**Invoice**

```text
draft → issued → partially_paid → paid
issued/partially_paid → overdue → partially_paid/paid
issued → void (only under fiscal rules)
issued/partially_paid/paid → credited/partially_credited through credit documents
```

Paid state is derived from allocations and credits, not manually typed.

**Payment**

```text
initiated → pending → succeeded
initiated/pending → failed | cancelled
succeeded → partially_refunded → refunded
succeeded → chargeback (with adjustment workflow)
```

**Ticket**

```text
new → open → in_progress → resolved → closed
open/in_progress ⇄ pending_customer/pending_internal
resolved → in_progress (reopen) or closed
```

### Appendix B — Initial domain-event catalog

- `tenant.activated`, `tenant.suspended`
- `membership.role_changed`, `membership.disabled`
- `subscriber.registered`, `subscriber.verified`, `subscriber.terminated`
- `service.activation_requested`, `service.renewed`, `service.package_change_requested`
- `service.suspension_requested`, `service.reconnection_requested`, `service.terminated`
- `invoice.issued`, `invoice.overdue`, `invoice.paid`, `invoice.credited`
- `payment.succeeded`, `payment.failed`, `payment.refunded`, `payment.chargeback`
- `wallet.topped_up`, `wallet.debited`, `wallet.low_balance`
- `commission.earned`, `commission.clawed_back`, `settlement.approved`
- `network.provisioning_requested`, `network.provisioning_succeeded`, `network.provisioning_failed`
- `network.session_started`, `network.session_updated`, `network.session_stopped`
- `network.quota_threshold_reached`, `network.device_unreachable`
- `ftth.onu_discovered`, `ftth.onu_mapped`, `ftth.outage_detected`, `ftth.outage_restored`
- `ticket.created`, `ticket.sla_breached`, `ticket.resolved`
- `notification.delivery_failed`, `webhook.delivery_failed`

Events represent facts. Commands/requests are not emitted as fake completed facts. Consumers are idempotent.

### Appendix C — Scheduled-job catalog

| Job | Frequency/trigger | Safety requirement |
|---|---|---|
| Recurring billing | Short scheduler interval; due records | Unique subscription period |
| Auto-renewal | Before service expiry | Idempotent payment and extension |
| Dunning evaluation | Hourly/daily per policy | Timezone and state recheck |
| Service expiry | Frequent bounded batches | Desired-state version and retry |
| Session stale detection | Frequent | Do not alter billing state |
| Quota evaluation | Accounting/scheduled | One threshold crossing per period |
| Network reconciliation | Per NAS/device interval | Owned objects only |
| Dynamic allocation | Time boundary | Debounce and missed-run recovery |
| Payment status reconciliation | Frequent/daily provider query | Amount/currency verification |
| Gateway settlement reconciliation | Daily/report arrival | Exception queue |
| Commission settlement | Period/manual approval | Locked batch |
| Report/export generation | On demand/schedule | Scope recheck and file expiry |
| Backup verification | Daily/scheduled | Restore drill separately |
| Retention/partition maintenance | Scheduled | Dry-run/metrics and legal policy |
| Webhook/outbox retry | Continuous | Deduplication/backoff |

### Appendix D — Initial permission families

Every resource SHOULD support explicit `read`, `create`, `update`, and state-appropriate actions; list/export and sensitive read MAY be separate.

- `platform.tenant.*`, `platform.health.read`, `platform.support.impersonate`
- `organization.branch.*`, `organization.area.*`, `organization.department.*`
- `identity.user.*`, `identity.role.*`, `identity.session.revoke`
- `subscriber.subscriber.read/create/update/import/export/terminate`
- `subscriber.service.activate/renew/suspend/reconnect/migrate/disconnect`
- `subscriber.document.read/upload/verify/export`
- `catalog.package.*`, `catalog.price.assign`, `catalog.policy.publish`
- `billing.invoice.read/create/issue/export/void/credit`
- `billing.payment.read/create/refund/reconcile`
- `finance.account.manage`, `finance.journal.read/post/reverse`, `finance.period.close`
- `partner.partner.*`, `partner.wallet.topup/adjust/withdraw`, `partner.commission.manage`, `partner.settlement.approve`
- `network.nas.read/manage/test`, `network.policy.manage/publish`
- `network.session.read/disconnect`, `network.job.read/retry`, `network.ipam.manage`
- `ftth.olt.*`, `ftth.onu.read/provision/diagnose/reboot/replace`
- `inventory.item.*`, `inventory.stock.adjust/transfer`, `inventory.purchase.approve`
- `field.workorder.read/manage/assign/complete`
- `support.ticket.read/create/reply/assign/internal_note/close`
- `communication.template.manage`, `communication.message.send/read`
- `report.<family>.read/export/schedule`
- `system.settings.read/manage`, `system.audit.read/export`, `system.integration.manage`

High-risk permissions SHOULD NOT be bundled into ordinary read/write roles.

### Appendix E — Architectural decision records required

- ADR-001: Modular monolith and process boundaries.
- ADR-002: Tenant keys, context resolution, and row-level security.
- ADR-003: Authentication/session and MFA approach.
- ADR-004: Double-entry ledger and immutable financial documents.
- ADR-005: Transactional outbox/inbox and queue semantics.
- ADR-006: FreeRADIUS SQL integration and accounting storage.
- ADR-007: Network desired/observed state and adapter contract.
- ADR-008: Money, timezone, invoice numbering, and proration.
- ADR-009: Object storage/document protection.
- ADR-010: Deployment topology and backup/DR.
- ADR-011: API versioning/idempotency/webhook security.
- ADR-012: Telemetry retention/analytics scaling.
- ADR-013: TypeScript business-core and Rust network-service responsibility boundary and protocol.
- ADR-014: Comprehensive audit event model, transactional guarantees, redaction, and tamper-evident archival.
- ADR-015: Vendor SaaS/self-hosted entitlement, subscriber measurement, and phased commercial billing.

### Appendix F — Acceptance test example

```text
Given an active prepaid PPPoE service expiring at 23:59:59 tenant-local time
  And the subscriber has an unpaid issued renewal invoice
  And the tenant policy grants two grace days followed by suspension
When the expiry evaluation runs repeatedly at and after expiry
Then exactly one grace transition is recorded
  And no duplicate invoice or notification is created
  And the RADIUS desired policy becomes the configured grace policy
When the router is unavailable
Then the service remains grace in the business system
  And network synchronization is visibly retrying/failed as appropriate
When a valid payment succeeds later
Then the payment and journal post exactly once
  And the renewed period is calculated according to the approved late-payment rule
  And the desired active policy is synchronized before full success is reported
```

### Appendix G — Glossary

- **AAA:** Authentication, Authorization, and Accounting.
- **Accounting (RADIUS):** Session/start/interim/stop telemetry; not the same as financial accounting.
- **ARPU:** Average revenue per user; formula must be specified.
- **BNG/NAS:** Broadband Network Gateway / Network Access Server.
- **Branch:** Operational subdivision within an ISP tenant.
- **CoA:** RADIUS Change of Authorization for an active session.
- **Credit note:** Fiscal document reducing/crediting an issued invoice.
- **Dunning:** Structured overdue reminder and collections process.
- **Double entry:** Accounting where every posted transaction has balanced debits and credits.
- **FTTH:** Fiber to the Home.
- **Grace period:** Defined post-expiry/due interval with specified service policy.
- **Idempotency:** Retrying an operation produces the same business effect, not duplicates.
- **Interim update:** Periodic RADIUS usage report for an active session.
- **Journal:** Balanced financial transaction containing debit/credit lines.
- **OLT/ONU:** Optical Line Terminal / Optical Network Unit.
- **Outbox:** Database-backed reliable handoff from a business transaction to async processing.
- **Partner:** Reseller, sub-reseller, retailer, or equivalent commercial actor.
- **PON:** Passive Optical Network.
- **Posted:** Financially finalized and immutable except through compensating entries.
- **PPPoE:** Point-to-Point Protocol over Ethernet.
- **RPO/RTO:** Recovery Point Objective / Recovery Time Objective.
- **Service:** A billable/provisionable connection or product owned by a subscriber.
- **Tenant:** An isolated ISP organization.
- **Wallet liability:** Unused prepaid partner/customer funds owed as future value or refund.

### Appendix H — Reference sources

Public baseline reviewed for this draft:

- Zal Ultra feature list: https://docs.onezeroart.com/zalultra/features.html
- Zal Ultra introduction: https://docs.onezeroart.com/zalultra/introduction.html
- Zal Pro introduction: https://docs.onezeroart.com/zalpro/introduction.html
- Zal Pro public product information: https://www.onezeroart.com/zal-pro-isp-crm

These sources establish a capability baseline only. Final behavior is governed by approved stakeholder requirements, legal/accounting rules, and tested implementation—not by marketing claims.

---

## Next Planning Artifacts Before Coding

The following should be derived from this master document and approved as separate review-friendly artifacts:

1. Feature and screenshot traceability matrix.
2. Final launch scope and module priority list.
3. Sitemap and clickable core-workflow prototype.
4. ERD with field-level dictionary and tenant keys.
5. Financial rulebook with journal and calculation examples.
6. Network integration/support matrix and lab-test plan.
7. API endpoint/event/permission catalogs generated from the final specification.
8. Migration field mappings and reconciliation checklist.
9. Phase-based effort estimate after team and external dependencies are known.
10. Final production acceptance and cutover sign-off document.

**End of Master Implementation Plan v0.2.0**


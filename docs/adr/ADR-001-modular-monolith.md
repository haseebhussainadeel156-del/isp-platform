# ADR-001: Modular Monolith with Separate Runtime Entry Points (No Docker)

**Status:** Accepted (Phase 1)  
**Date:** 2026-12-27

## Context
The platform serves ISP operations from CRM/billing through AAA/RADIUS and FTTH, starting with a solo developer at 5k–20k subscriber scale. Introducing microservices early adds distributed transaction failures, deployment overhead, and debugging complexity with no throughput benefit at launch.

## Decision
Build **one modular TypeScript monorepo** (npm workspaces) with clean package boundaries (`@isp/domain`, `@isp/config`, `@isp/rbac`, `@isp/database`, `@isp/auth`, `@isp/audit`, `@isp/queue`, `@isp/storage`, `@isp/api-client`, `@isp/ui`) and four independently runnable processes:

- `apps/api` — NestJS HTTP API (and OpenAPI export)
- `apps/worker` — Outbox relay + BullMQ consumers (separate `outbox-events`, `notifications`, and `dead-letter` queues)
- `apps/scheduler` — PostgreSQL advisory-lock cron enqueuer
- `apps/web` — Next.js 15 App Router console

Local development and self-hosted deployments run **natively without Docker** (PostgreSQL + Redis + Node + `systemd` units on Linux). Rust network agents remain deferred (C-11) until Phase 4 benchmarks prove a specific workload needs them.

## Consequences
- **Positive:** Single schema, atomic DB transactions, zero network hops between modules, simple Linux deployment and backup/restore.
- **Trade-off:** Requires discipline keeping module boundaries crisp so hot workloads can still be extracted later if scale demands.

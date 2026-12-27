# ISP Operations Platform

Multi-tenant ISP CRM, AAA, and billing platform (TypeScript / NestJS / Prisma / PostgreSQL / Redis).
**No Docker required** for local development or deployment.

## Quick Start (Linux)

Prerequisites: Node.js >= 20.11, native PostgreSQL 16/18, and native Redis 7 (`sudo apt install postgresql redis-server`).

```bash
git clone <repo-url> && cd Techways-CRM
bash scripts/dev-setup.sh          # creates isp_app role, isp_dev/isp_test DBs, .env.development, migrates & seeds
bash scripts/redis-start.sh        # starts native redis-server (no Docker)
npm run build && npm test          # build workspace + run unit tests
RUN_DB_TESTS=true npm test         # run unit + real PostgreSQL migration & RLS isolation tests
```

## Common Commands

| Command                                 | What it does                                                                                            |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `bash scripts/verify-linux.sh`          | Full Stage A Linux check (install, format, lint, typecheck, 2x migrate, 2x seed, unit + RLS tests)      |
| `npm run lint` / `npm run format:check` | ESLint + Prettier checks across the monorepo                                                            |
| `npm run typecheck`                     | Runs ESLint + TypeScript project-reference build                                                        |
| `npm run db:migrate`                    | Applies Prisma migrations including RLS policies and append-only audit triggers                         |
| `npm run db:seed`                       | Idempotent seed of permissions, role templates, and dev Platform Owner (`dev@local.dev`, dev/test only) |
| `npm run bootstrap:owner`               | One-time Platform Owner creation for production/staging (never uses dev defaults)                       |
| `npm run dev:api`                       | Starts the NestJS API on `API_PORT` (default `3001`)                                                    |

## Deployment & Testing

- Full Linux upload, deploy, direct-password (no SMTP), and testing guide: [docs/LINUX_DEPLOY_AND_TEST_GUIDE.md](docs/LINUX_DEPLOY_AND_TEST_GUIDE.md)
- Phase 1 Gate Review checklist & ADRs: [docs/PHASE_1_GATE_REVIEW.md](docs/PHASE_1_GATE_REVIEW.md)

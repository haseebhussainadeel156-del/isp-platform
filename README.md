# ISP Operations Platform

Multi-tenant ISP CRM, AAA, and billing platform (TypeScript / NestJS / Prisma / PostgreSQL / Redis).
**No Docker required** for local development or deployment. Direct-password account creation works out of the box (**no SMTP required**).

## Supported Versions

| Component      | Version                                                                                                 | Notes                            |
| -------------- | ------------------------------------------------------------------------------------------------------- | -------------------------------- |
| **Node.js**    | `>= 20.11` (LTS `20` or `22` recommended)                                                               | CI runs Node 20                  |
| **PostgreSQL** | `16` or `18` native                                                                                     | Migrations require no extensions |
| **Redis**      | `7` native                                                                                              | Used by BullMQ worker queues     |
| **Core Stack** | NestJS `11.2`, Prisma `6.19`, Next.js `15.5`, React `19.1`, TypeScript `5.9`, Zod `3.25`, BullMQ `5.81` | Pinned in `package-lock.json`    |

## Quick Start (Linux)

```bash
sudo apt install -y postgresql redis-server
git clone https://github.com/haseebhussainadeel156-del/isp-platform.git
cd isp-platform
bash scripts/dev-setup.sh          # creates isp_app role, isp_dev/isp_test DBs, .env.development, migrates & seeds
bash scripts/redis-start.sh        # starts native redis-server (no Docker)
bash scripts/verify-linux.sh --no-install
```

## Common Commands

| Command                                 | What it does                                                                                                           |
| --------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `bash scripts/verify-linux.sh`          | Full Phase 1 Linux check (install, format, lint, typecheck, 2× migrate, 2× seed, unit + real DB tests, OpenAPI client) |
| `npm run lint` / `npm run format:check` | ESLint + Prettier checks across the monorepo                                                                           |
| `npm run typecheck`                     | Runs ESLint + TypeScript project-reference build + `@isp/web` typecheck                                                |
| `npm run db:migrate`                    | Applies Prisma migrations including RLS policies and append-only audit triggers                                        |
| `npm run db:seed`                       | Idempotent seed of permissions, role templates, and dev Platform Owner (`dev@local.dev`, dev/test only)                |
| `npm run bootstrap:owner`               | One-time Platform Owner creation for production/staging (never uses dev defaults)                                      |
| `npm run dev:api`                       | Starts the NestJS API on `API_PORT` (default `3001`)                                                                   |
| `npm run dev:worker`                    | Starts outbox relay + BullMQ worker                                                                                    |
| `npm run dev:scheduler`                 | Starts PostgreSQL advisory-lock scheduler                                                                              |
| `npm run dev:web`                       | Starts the Next.js admin console on port `3000`                                                                        |

## Deployment & Testing

- Full Linux upload, deploy, direct-password (no SMTP), and testing guide: [docs/LINUX_DEPLOY_AND_TEST_GUIDE.md](docs/LINUX_DEPLOY_AND_TEST_GUIDE.md)
- Phase 1 Gate Review checklist & ADRs: [docs/PHASE_1_GATE_REVIEW.md](docs/PHASE_1_GATE_REVIEW.md)

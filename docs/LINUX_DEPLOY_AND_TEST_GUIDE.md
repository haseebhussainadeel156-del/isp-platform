# Linux Server Upload, Deploy & Testing Guide (No Docker, No SMTP)

Complete step-by-step guide to upload this repository to a **Linux server** (Ubuntu 22.04/24.04 or Debian 12), install native dependencies (**zero Docker**), create accounts directly with passwords (**no SMTP required**), run all 4 services, and execute every Phase 1 test.

---

## 1. Which Files to Upload (and What to Skip)

### ✅ UPLOAD these files & folders to `/opt/isp-platform`

| Path | Why it is needed |
|---|---|
| `apps/` | Source code for `api`, `worker`, `scheduler`, and `web` |
| `packages/` | Source code + Prisma schema + migrations + tests for all shared packages |
| `scripts/` | Setup, Redis, backup, restore-drill, bootstrap, OpenAPI client gen, load check |
| `infra/` | Linux `systemd` backup service & timer templates |
| `docs/` | Master plan, Phase 1–3 subtasks, ADRs, gate review checklist |
| `package.json`, `package-lock.json` | Exact workspace dependency lockfile (required for `npm ci`) |
| `tsconfig.base.json`, `tsconfig.build.json` | TypeScript project-reference build configuration |
| `vitest.config.ts` | Test runner configuration |
| `eslint.config.mjs`, `.prettierrc.json`, `.prettierignore`, `.editorconfig`, `.gitattributes` | Lint, formatting, and line-ending rules |
| `.env.development.example`, `.env.test` | Environment templates (`.env.production` you create on the server!) |
| `.gitignore`, `README.md`, `openapi.json` | Repo metadata and exported API contract |
| `.github/` *(optional)* | GitHub Actions Linux CI workflow |

### ❌ DO NOT upload these (skip / exclude)

| Path | Why to skip |
|---|---|
| `node_modules/` | OS-specific binaries (e.g. `argon2`, Prisma engines). Always rebuild with `npm ci` on Linux! |
| `.pgdata/` | Local Windows PostgreSQL cluster data |
| `.tools/` | Local Windows portable Redis zip/binaries |
| `data/` | Local uploads, Redis PID/logs, temp backups |
| `dist/`, `apps/web/.next/`, `*.tsbuildinfo` | Compiled outputs — rebuild cleanly on Linux |
| `.env`, `.env.development`, `.env.production` | Local secrets — create server env directly on the server |

### Fastest Upload Command (from your Windows PC)

If you use Git (recommended): push the repo to GitHub/GitLab and `git clone` on the server — `.gitignore` automatically skips everything above.

Or pack a clean archive with `tar` (PowerShell on Windows 10/11):

```powershell
cd F:\Techways-CRM
tar -czf isp-platform.tar.gz `
  --exclude="node_modules" `
  --exclude=".pgdata" `
  --exclude=".tools" `
  --exclude="data" `
  --exclude="dist" `
  --exclude=".next" `
  --exclude="*.tsbuildinfo" `
  --exclude=".env" `
  --exclude=".env.development" `
  --exclude=".env.production" `
  .
scp isp-platform.tar.gz user@YOUR_SERVER_IP:/tmp/
```

Then on the Linux server:

```bash
sudo mkdir -p /opt/isp-platform
sudo chown "$USER":"$USER" /opt/isp-platform
tar -xzf /tmp/isp-platform.tar.gz -C /opt/isp-platform
cd /opt/isp-platform
```

*(If any `.sh` script lost LF endings during transfer, run `sed -i 's/\r$//' scripts/*.sh` once.)*

---

## 2. Install Native Prerequisites on Linux (No Docker)

```bash
sudo apt update
sudo apt install -y curl git build-essential postgresql postgresql-client redis-server

# Install Node.js 20 LTS (or 22 LTS)
curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
sudo apt install -y nodejs

# Verify versions
node -v        # >= 20.11
npm -v
psql --version # PostgreSQL 16 or 18
redis-server --version
```

Enable PostgreSQL and Redis:

```bash
sudo systemctl enable --now postgresql
sudo systemctl enable --now redis-server
redis-cli ping   # should print: PONG
```

---

## 3. Configure Database Roles & Environment

### Option A — Quick Test / Dev Server (Automated)

Make sure `postgres` allows local TCP password/trust auth for `127.0.0.1` (or set `PGPASSWORD`), then run:

```bash
cd /opt/isp-platform
chmod +x scripts/*.sh
bash scripts/dev-setup.sh
```

This single script:
1. Checks Node, `psql`, and prerequisites
2. Creates `.env.development` (using port `5432`)
3. Creates restricted role `isp_app` (`NOSUPERUSER NOBYPASSRLS`) via `scripts/init-role.sql`
4. Creates `isp_dev` and `isp_test` databases
5. Runs `npm ci`, generates Prisma Client, applies all migrations (with RLS + append-only audit triggers), and seeds permissions + role templates + `dev@local.dev`

> **Tip:** If Ubuntu's default `postgres` user has no TCP password yet:
> ```bash
> sudo -u postgres psql -c "ALTER USER postgres WITH PASSWORD 'your_strong_pg_pass';"
> ```
> Then update `ADMIN_DATABASE_URL` in `.env.development` / `.env.test` to include `:your_strong_pg_pass`, and run `PGPASSWORD=your_strong_pg_pass bash scripts/dev-setup.sh`.

### Option B — Production / Staging Server

1. Create `isp_app` and your database, then **immediately change `isp_app`'s password**:
   ```bash
   sudo -u postgres psql -v ON_ERROR_STOP=1 -f scripts/init-role.sql
   sudo -u postgres psql -c "ALTER ROLE isp_app WITH PASSWORD 'STRONG_APP_PASSWORD';"
   sudo -u postgres createdb isp_prod
   ```

2. Create `/opt/isp-platform/.env.production` (generate real random secrets!):
   ```bash
   JWT_SECRET="$(node -e "console.log(require('crypto').randomBytes(48).toString('hex'))")"
   ENCRYPTION_KEY="$(node -e "console.log(require('crypto').randomBytes(32).toString('hex'))")"

   cat > .env.production <<EOF
   NODE_ENV=production
   API_PORT=3001
   WEB_ORIGIN=http://YOUR_SERVER_IP:3000
   APP_URL=http://YOUR_SERVER_IP:3000

   DATABASE_URL=postgresql://isp_app:STRONG_APP_PASSWORD@127.0.0.1:5432/isp_prod?schema=public
   ADMIN_DATABASE_URL=postgresql://postgres:STRONG_PG_PASSWORD@127.0.0.1:5432/isp_prod?schema=public
   REDIS_URL=redis://127.0.0.1:6379

   JWT_SECRET=${JWT_SECRET}
   ENCRYPTION_KEY=${ENCRYPTION_KEY}

   # Set COOKIE_SECURE=true once HTTPS/Nginx TLS is configured!
   COOKIE_SECURE=true
   SESSION_TTL_MINUTES=480
   INVITATION_TTL_HOURS=72
   PASSWORD_RESET_TTL_MINUTES=30
   RECOVERY_CODE_COUNT=10

   STORAGE_LOCAL_DIR=/opt/isp-platform/data/uploads
   # No SMTP right now -> create users directly with password!
   EXPOSE_INVITE_TOKEN=false

   LOGIN_RATE_LIMIT_MAX=30
   LOGIN_RATE_LIMIT_WINDOW_SECONDS=60
   WORKER_RELAY_INTERVAL_MS=2000
   SCHEDULER_INTERVAL_MS=60000
   EOF
   chmod 600 .env.production
   ```

3. Install dependencies, build, migrate, and create your real Platform Owner:
   ```bash
   npm ci
   npm run build
   npm run build -w @isp/web

   set -a && source .env.production && set +a
   DATABASE_URL="$ADMIN_DATABASE_URL" npm run db:migrate

   # One-time real Platform Owner (never uses dev defaults)
   OWNER_EMAIL="admin@yourdomain.com" \
   OWNER_NAME="Platform Admin" \
   OWNER_PASSWORD="ChangeThisStrongPass!23" \
   npm run bootstrap:owner
   ```

---

## 4. Run All Tests on Linux (Full Phase 1 Gate Verification)

Make sure `.env.test` points to your Linux PostgreSQL port (`5432`, not `5433`!) and credentials, then run:

```bash
# Update .env.test port from 5433 -> 5432 if needed
sed -i 's/localhost:5433/127.0.0.1:5432/g' .env.test

# Run the entire Stage A-D verification pipeline:
bash scripts/verify-linux.sh --no-install
```

That single command verifies:
1. Prettier format check
2. ESLint (zero errors/warnings)
3. TypeScript project-reference build + Next.js typecheck
4. Migrations run **twice** (proves idempotency)
5. Seed runs **twice** (proves idempotency)
6. **All 8 unit test suites** (`domain`, `config`, `rbac`, `auth`, `audit`, `queue`, `storage`, `api-client`)
7. **All 3 real PostgreSQL integration suites (`RUN_DB_TESTS=true`)**:
   - `packages/database/test/migration-rls.test.ts` (0 rows returned as `isp_app` without tenant context, Tenant A/B isolation, append-only audit denial, secret tables denied)
   - `apps/api/test/stage-b.test.ts` (full auth/MFA/recovery/reset lifecycle, C-21 gain/loss/ceiling, PO context switch/exit, direct password creation with no SMTP, **52 forged cross-tenant attempts**)
   - `apps/api/test/stage-c.test.ts` (scheduler advisory lock/dedupe, file upload/extension check/download-denied audit, secret refs, branch settings, entitlements, correlation-filtered audit)
8. OpenAPI export (`openapi.json`) + `@isp/api-client` regeneration (**40+ operations**)

### Backup & Restore Drill Test

```bash
set -a && source .env.development && set +a
bash scripts/backup.sh
bash scripts/restore-drill.sh
CHECK_AGE_HOURS=26 bash scripts/backup.sh
```

Expected: `Restore drill PASSED in Xs (RLS verified on all 10 tenant-scoped tables).`

### Load Check (100 Concurrent Requests, p95 < 500 ms)

Start the API in terminal 1 (`npm run dev:api`), then in terminal 2:

```bash
API_URL=http://127.0.0.1:3001/v1 \
LOAD_EMAIL=dev@local.dev \
LOAD_PASSWORD=devpassword123 \
node scripts/load-check.mjs
```

---

## 5. Start All 4 Processes

### Quick Foreground / Testing Mode (4 terminals or `tmux`)

```bash
npm run build
npm run build -w @isp/web

# Terminal 1 — API (http://YOUR_SERVER_IP:3001/v1, Swagger: /docs)
ENV_FILE=.env.development npm run dev:api

# Terminal 2 — Background Worker (outbox relay + BullMQ + DLQ)
ENV_FILE=.env.development npm run dev:worker

# Terminal 3 — Scheduler (PostgreSQL advisory-lock cron)
ENV_FILE=.env.development npm run dev:scheduler

# Terminal 4 — Web Dashboard (http://YOUR_SERVER_IP:3000)
NEXT_PUBLIC_API_URL=http://YOUR_SERVER_IP:3001/v1 npm run start -w @isp/web
```

> **Note:** On a remote server without HTTPS yet, HTTP-only cookies work best over `http://localhost:3000` (SSH tunnel) or with `COOKIE_SECURE=false` for temporary HTTP testing:
> ```bash
> ssh -L 3000:127.0.0.1:3000 -L 3001:127.0.0.1:3001 user@YOUR_SERVER_IP
> ```
> Then open `http://localhost:3000` in your browser! (For real production, put Nginx + Let's Encrypt HTTPS in front and set `COOKIE_SECURE=true`.)

### Production `systemd` Units (No Docker)

Create unit files under `/etc/systemd/system/` (example for API — copy pattern for `worker`, `scheduler`, and `web`):

```ini
# /etc/systemd/system/isp-api.service
[Unit]
Description=ISP Platform API
After=network.target postgresql.service redis-server.service

[Service]
Type=simple
User=isp
WorkingDirectory=/opt/isp-platform
EnvironmentFile=/opt/isp-platform/.env.production
ExecStart=/usr/bin/node /opt/isp-platform/apps/api/dist/main.js
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
```

Enable nightly backups too:

```bash
sudo cp infra/systemd/isp-backup.service infra/systemd/isp-backup.timer /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now isp-backup.timer
```

---

## 6. Direct Password Walkthrough (No SMTP Required!)

1. Open `http://localhost:3000/login` and sign in as Platform Owner (`dev@local.dev` / `devpassword123` in dev, or your `bootstrap:owner` account in prod).
2. Open **Platform → Create ISP**: enter ISP Name, Slug, Owner Name, Owner Email, and **Owner Password** (min 10 chars). The owner is **ACTIVE immediately** — zero email/invite link needed!
3. Click **Enter workspace** (audited reason) — OR sign out and log in directly as the ISP Owner using the workspace slug.
4. Open **Branches → New branch** to add another branch.
5. Open **Staff → Add staff**: enter Name, Email, **Password** (min 10 chars), and choose either a **Role template** or **Custom permissions** (permissions you lack are greyed out). Staff is **ACTIVE immediately** and can log in right away!
6. Open **Settings** to change tenant currency/timezone, toggle module entitlements, or save secret references (`env:VAR_NAME`).
7. Open **Audit Log** to verify every action and denied attempt is recorded with its correlation ID.

*(Optional: Invite-link endpoints remain in the API if you add SMTP later — just leave `password` blank in the API call.)*

---

## 7. Quick Troubleshooting

| Symptom | Fix |
|---|---|
| `permission denied` on `scripts/*.sh` | Run `chmod +x scripts/*.sh` |
| `/usr/bin/env: 'bash\r': No such file or directory` | Run `sed -i 's/\r$//' scripts/*.sh` |
| `ECONNREFUSED 127.0.0.1:5433` | `.env.test` / `.env.development` had port `5433`; replace with `5432` |
| `password authentication failed for user "postgres"` | Set password via `sudo -u postgres psql -c "ALTER USER postgres WITH PASSWORD '...';"` and update `ADMIN_DATABASE_URL` |
| `ECONNREFUSED 127.0.0.1:6379` | Run `sudo systemctl start redis-server` (or `bash scripts/redis-start.sh`) |
| `COOKIE_SECURE must be true in production` | Put HTTPS reverse proxy in front and set `COOKIE_SECURE=true` (or use `NODE_ENV=development` while testing over HTTP) |

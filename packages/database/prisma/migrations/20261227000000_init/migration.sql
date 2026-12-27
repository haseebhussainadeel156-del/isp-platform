-- Phase 1 Initial Migration — Foundation, Identity, RLS & Append-Only Audit
-- Compatible with PostgreSQL 16/18 on Linux and Windows (no extensions required).

-- ---------------------------------------------------------------------------
-- Enums
-- ---------------------------------------------------------------------------
CREATE TYPE "TenantStatus" AS ENUM ('ACTIVE', 'SUSPENDED');
CREATE TYPE "UserStatus" AS ENUM ('INVITED', 'ACTIVE', 'DISABLED');
CREATE TYPE "MembershipStatus" AS ENUM ('INVITED', 'ACTIVE', 'DISABLED');
CREATE TYPE "BranchStatus" AS ENUM ('ACTIVE', 'INACTIVE');
CREATE TYPE "ActorType" AS ENUM ('USER', 'PLATFORM_OWNER', 'SYSTEM');
CREATE TYPE "AuditOutcome" AS ENUM ('SUCCESS', 'DENIED');
CREATE TYPE "FileStatus" AS ENUM ('READY', 'QUARANTINED', 'DELETED');

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------
CREATE TABLE "tenants" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "status" "TenantStatus" NOT NULL DEFAULT 'ACTIVE',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "tenants_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "users" (
    "id" UUID NOT NULL,
    "email" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "password_hash" TEXT,
    "status" "UserStatus" NOT NULL DEFAULT 'INVITED',
    "is_platform_owner" BOOLEAN NOT NULL DEFAULT false,
    "mfa_enabled" BOOLEAN NOT NULL DEFAULT false,
    "mfa_secret" TEXT,
    "mfa_enrolled_at" TIMESTAMPTZ(6),
    "last_login_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "permissions" (
    "code" TEXT NOT NULL,
    "family" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "tenant_scoped" BOOLEAN NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "permissions_pkey" PRIMARY KEY ("code")
);

CREATE TABLE "role_templates" (
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "role_templates_pkey" PRIMARY KEY ("code")
);

CREATE TABLE "role_template_permissions" (
    "template_code" TEXT NOT NULL,
    "permission_code" TEXT NOT NULL,

    CONSTRAINT "role_template_permissions_pkey" PRIMARY KEY ("template_code", "permission_code")
);

CREATE TABLE "branches" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "status" "BranchStatus" NOT NULL DEFAULT 'ACTIVE',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "branches_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "user_memberships" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "branch_id" UUID,
    "parent_membership_id" UUID,
    "role_template_code" TEXT,
    "status" "MembershipStatus" NOT NULL DEFAULT 'INVITED',
    "created_by_user_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "user_memberships_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "membership_permissions" (
    "tenant_id" UUID NOT NULL,
    "membership_id" UUID NOT NULL,
    "permission_code" TEXT NOT NULL,

    CONSTRAINT "membership_permissions_pkey" PRIMARY KEY ("membership_id", "permission_code")
);

CREATE TABLE "invitations" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "membership_id" UUID NOT NULL,
    "email" TEXT NOT NULL,
    "token_hash" TEXT NOT NULL,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "accepted_at" TIMESTAMPTZ(6),
    "revoked_at" TIMESTAMPTZ(6),
    "created_by_user_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "invitations_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "sessions" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "tenant_id" UUID,
    "membership_id" UUID,
    "branch_id" UUID,
    "permissions" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "revoked_at" TIMESTAMPTZ(6),
    "ip" TEXT,
    "user_agent" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sessions_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "settings" (
    "tenant_id" UUID NOT NULL,
    "key" TEXT NOT NULL,
    "value" JSONB NOT NULL,
    "updated_by_user_id" UUID,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "settings_pkey" PRIMARY KEY ("tenant_id", "key")
);

CREATE TABLE "audit_events" (
    "id" UUID NOT NULL,
    "tenant_id" UUID,
    "actor_type" "ActorType" NOT NULL,
    "actor_user_id" UUID,
    "actor_membership_id" UUID,
    "action" TEXT NOT NULL,
    "resource_type" TEXT,
    "resource_id" TEXT,
    "outcome" "AuditOutcome" NOT NULL DEFAULT 'SUCCESS',
    "ip" TEXT,
    "user_agent" TEXT,
    "correlation_id" TEXT,
    "metadata" JSONB,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audit_events_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "outbox_events" (
    "id" UUID NOT NULL,
    "tenant_id" UUID,
    "aggregate_type" TEXT NOT NULL,
    "aggregate_id" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "schema_version" INTEGER NOT NULL DEFAULT 1,
    "payload" JSONB NOT NULL DEFAULT '{}',
    "correlation_id" TEXT,
    "causation_id" TEXT,
    "dedupe_key" TEXT,
    "occurred_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "published_at" TIMESTAMPTZ(6),
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "last_error" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "outbox_events_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "inbox_deduplication" (
    "consumer" TEXT NOT NULL,
    "dedupe_key" TEXT NOT NULL,
    "processed_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "result" JSONB,

    CONSTRAINT "inbox_deduplication_pkey" PRIMARY KEY ("consumer", "dedupe_key")
);

CREATE TABLE "file_objects" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "uploaded_by_user_id" UUID NOT NULL,
    "filename" TEXT NOT NULL,
    "content_type" TEXT NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "sha256" TEXT NOT NULL,
    "storage_key" TEXT NOT NULL,
    "status" "FileStatus" NOT NULL DEFAULT 'READY',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "file_objects_pkey" PRIMARY KEY ("id")
);

-- ---------------------------------------------------------------------------
-- Indexes & Unique Constraints
-- ---------------------------------------------------------------------------
CREATE UNIQUE INDEX "tenants_slug_key" ON "tenants"("slug");
CREATE UNIQUE INDEX "users_email_key" ON "users"("email");

CREATE INDEX "branches_tenant_id_idx" ON "branches"("tenant_id");
CREATE UNIQUE INDEX "branches_tenant_id_code_key" ON "branches"("tenant_id", "code");

CREATE INDEX "user_memberships_tenant_id_idx" ON "user_memberships"("tenant_id");
CREATE INDEX "user_memberships_tenant_id_branch_id_idx" ON "user_memberships"("tenant_id", "branch_id");
CREATE INDEX "user_memberships_parent_membership_id_idx" ON "user_memberships"("parent_membership_id");
CREATE UNIQUE INDEX "user_memberships_tenant_id_user_id_key" ON "user_memberships"("tenant_id", "user_id");

CREATE INDEX "membership_permissions_tenant_id_idx" ON "membership_permissions"("tenant_id");

CREATE UNIQUE INDEX "invitations_token_hash_key" ON "invitations"("token_hash");
CREATE INDEX "invitations_tenant_id_idx" ON "invitations"("tenant_id");
CREATE INDEX "invitations_tenant_id_email_idx" ON "invitations"("tenant_id", "email");

CREATE INDEX "sessions_user_id_idx" ON "sessions"("user_id");

CREATE INDEX "audit_events_tenant_id_created_at_id_idx" ON "audit_events"("tenant_id", "created_at" DESC, "id");
CREATE INDEX "audit_events_tenant_id_action_idx" ON "audit_events"("tenant_id", "action");

CREATE UNIQUE INDEX "outbox_events_dedupe_key_key" ON "outbox_events"("dedupe_key");
CREATE INDEX "outbox_events_published_at_occurred_at_idx" ON "outbox_events"("published_at", "occurred_at");
CREATE INDEX "outbox_events_tenant_id_occurred_at_idx" ON "outbox_events"("tenant_id", "occurred_at");

CREATE UNIQUE INDEX "file_objects_storage_key_key" ON "file_objects"("storage_key");
CREATE INDEX "file_objects_tenant_id_created_at_idx" ON "file_objects"("tenant_id", "created_at");

-- ---------------------------------------------------------------------------
-- Foreign Keys
-- ---------------------------------------------------------------------------
ALTER TABLE "role_template_permissions"
    ADD CONSTRAINT "role_template_permissions_template_code_fkey"
    FOREIGN KEY ("template_code") REFERENCES "role_templates"("code") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "role_template_permissions"
    ADD CONSTRAINT "role_template_permissions_permission_code_fkey"
    FOREIGN KEY ("permission_code") REFERENCES "permissions"("code") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "branches"
    ADD CONSTRAINT "branches_tenant_id_fkey"
    FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "user_memberships"
    ADD CONSTRAINT "user_memberships_tenant_id_fkey"
    FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "user_memberships"
    ADD CONSTRAINT "user_memberships_user_id_fkey"
    FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "user_memberships"
    ADD CONSTRAINT "user_memberships_branch_id_fkey"
    FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "user_memberships"
    ADD CONSTRAINT "user_memberships_parent_membership_id_fkey"
    FOREIGN KEY ("parent_membership_id") REFERENCES "user_memberships"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "membership_permissions"
    ADD CONSTRAINT "membership_permissions_membership_id_fkey"
    FOREIGN KEY ("membership_id") REFERENCES "user_memberships"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "membership_permissions"
    ADD CONSTRAINT "membership_permissions_permission_code_fkey"
    FOREIGN KEY ("permission_code") REFERENCES "permissions"("code") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "invitations"
    ADD CONSTRAINT "invitations_tenant_id_fkey"
    FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "invitations"
    ADD CONSTRAINT "invitations_membership_id_fkey"
    FOREIGN KEY ("membership_id") REFERENCES "user_memberships"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "sessions"
    ADD CONSTRAINT "sessions_user_id_fkey"
    FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "settings"
    ADD CONSTRAINT "settings_tenant_id_fkey"
    FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "audit_events"
    ADD CONSTRAINT "audit_events_tenant_id_fkey"
    FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "outbox_events"
    ADD CONSTRAINT "outbox_events_tenant_id_fkey"
    FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "file_objects"
    ADD CONSTRAINT "file_objects_tenant_id_fkey"
    FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- Row-Level Security (RLS) Helpers & Policies
-- ---------------------------------------------------------------------------
-- Returns the active transaction-local tenant UUID, or NULL when unset/empty.
-- Because `col = NULL` evaluates to UNKNOWN (false in RLS), queries executed as
-- `isp_app` without `SET LOCAL app.tenant_id = '<uuid>'` return ZERO rows.
CREATE OR REPLACE FUNCTION app_tenant_id()
RETURNS UUID
LANGUAGE sql
STABLE
AS $$
  SELECT NULLIF(current_setting('app.tenant_id', true), '')::uuid;
$$;

-- Tenants table scopes on `id`.
ALTER TABLE "tenants" ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "tenant_isolation" ON "tenants";
CREATE POLICY "tenant_isolation" ON "tenants"
    USING ("id" = app_tenant_id())
    WITH CHECK ("id" = app_tenant_id());

-- Every tenant-scoped table scopes on `tenant_id`.
DO $$
DECLARE
  tbl TEXT;
  scoped_tables TEXT[] := ARRAY[
    'branches',
    'user_memberships',
    'membership_permissions',
    'invitations',
    'sessions',
    'settings',
    'audit_events',
    'outbox_events',
    'file_objects'
  ];
BEGIN
  FOREACH tbl IN ARRAY scoped_tables LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %I', tbl);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I USING ("tenant_id" = app_tenant_id()) WITH CHECK ("tenant_id" = app_tenant_id())',
      tbl
    );
  END LOOP;
END
$$;

-- ---------------------------------------------------------------------------
-- Append-Only Audit Protection (rejects UPDATE/DELETE/TRUNCATE for every role)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION prevent_audit_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'audit_events is append-only: % is forbidden', TG_OP
    USING ERRCODE = '42501';
END;
$$;

DROP TRIGGER IF EXISTS "audit_events_no_update" ON "audit_events";
CREATE TRIGGER "audit_events_no_update"
    BEFORE UPDATE ON "audit_events"
    FOR EACH ROW EXECUTE FUNCTION prevent_audit_mutation();

DROP TRIGGER IF EXISTS "audit_events_no_delete" ON "audit_events";
CREATE TRIGGER "audit_events_no_delete"
    BEFORE DELETE ON "audit_events"
    FOR EACH ROW EXECUTE FUNCTION prevent_audit_mutation();

DROP TRIGGER IF EXISTS "audit_events_no_truncate" ON "audit_events";
CREATE TRIGGER "audit_events_no_truncate"
    BEFORE TRUNCATE ON "audit_events"
    FOR EACH STATEMENT EXECUTE FUNCTION prevent_audit_mutation();

-- ---------------------------------------------------------------------------
-- Least-Privilege Grants for `isp_app` (applied automatically if role exists)
-- ---------------------------------------------------------------------------
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'isp_app') THEN
    GRANT USAGE ON SCHEMA public TO isp_app;
    GRANT EXECUTE ON FUNCTION app_tenant_id() TO isp_app;

    -- Global reference tables: read-only
    GRANT SELECT ON "permissions", "role_templates", "role_template_permissions" TO isp_app;

    -- Global users: no hard deletes
    GRANT SELECT, INSERT, UPDATE ON "users" TO isp_app;
    REVOKE DELETE ON "users" FROM isp_app;

    -- Inbox deduplication
    GRANT SELECT, INSERT, UPDATE ON "inbox_deduplication" TO isp_app;

    -- Tenant-scoped business tables (constrained by RLS policies above)
    GRANT SELECT, INSERT, UPDATE, DELETE ON
      "tenants",
      "branches",
      "user_memberships",
      "membership_permissions",
      "invitations",
      "sessions",
      "settings",
      "outbox_events",
      "file_objects"
      TO isp_app;

    -- Audit events: INSERT + SELECT only (append-only at privilege AND trigger levels)
    GRANT SELECT, INSERT ON "audit_events" TO isp_app;
    REVOKE UPDATE, DELETE, TRUNCATE ON "audit_events" FROM isp_app;
  END IF;
END
$$;

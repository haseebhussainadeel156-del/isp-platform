-- Move Pool and Expire Pool onto package_versions to match Zalpro package layout
-- (future Phase 4 networking will read these values directly from the package snapshot).

ALTER TABLE "package_versions"
    ADD COLUMN "pool" TEXT,
    ADD COLUMN "expire_pool" TEXT;

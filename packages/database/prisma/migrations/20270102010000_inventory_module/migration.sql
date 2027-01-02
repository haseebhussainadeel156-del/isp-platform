-- Inventory, Equipment Assignment (WS-EQ-001 / WS-REV-002), and Procurement (§18)

-- Enums
CREATE TYPE "InventoryItemType" AS ENUM ('ONU', 'ROUTER', 'STB', 'CABLE', 'ACCESSORY', 'OTHER');
CREATE TYPE "InventoryTrackingMode" AS ENUM ('QUANTITY', 'SERIAL');
CREATE TYPE "WarehouseType" AS ENUM ('MAIN', 'BRANCH_STORE', 'TECHNICIAN_VAN');
CREATE TYPE "SerialAssetStatus" AS ENUM ('IN_STOCK', 'RESERVED', 'IN_TRANSIT', 'DEPLOYED', 'SOLD', 'DEFECTIVE', 'RETURNED', 'WRITTEN_OFF');
CREATE TYPE "EquipmentCondition" AS ENUM ('NEW', 'GOOD', 'USED', 'DAMAGED');
CREATE TYPE "StockMovementType" AS ENUM ('RECEIPT', 'ISSUE', 'RETURN', 'TRANSFER_OUT', 'TRANSFER_IN', 'ADJUSTMENT', 'INSTALLATION', 'SALE', 'WRITE_OFF', 'REPLACEMENT');
CREATE TYPE "EquipmentOwnershipMode" AS ENUM ('CUSTOMER_OWN', 'SOLD_TO_CUSTOMER', 'PROVIDED_BY_ISP');
CREATE TYPE "PurchaseOrderStatus" AS ENUM ('DRAFT', 'APPROVED', 'PARTIALLY_RECEIVED', 'RECEIVED', 'CANCELLED');

-- Categories
CREATE TABLE "inventory_categories" (
  "id" UUID NOT NULL,
  "tenant_id" UUID NOT NULL,
  "parent_id" UUID,
  "name" TEXT NOT NULL,
  "code" TEXT NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "inventory_categories_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "inventory_categories_tenant_id_code_key" ON "inventory_categories"("tenant_id", "code");
CREATE INDEX "inventory_categories_tenant_id_parent_id_idx" ON "inventory_categories"("tenant_id", "parent_id");

-- Suppliers
CREATE TABLE "suppliers" (
  "id" UUID NOT NULL,
  "tenant_id" UUID NOT NULL,
  "name" TEXT NOT NULL,
  "code" TEXT NOT NULL,
  "phone" TEXT,
  "email" TEXT,
  "address" TEXT,
  "tax_number" TEXT,
  "notes" TEXT,
  "is_active" BOOLEAN NOT NULL DEFAULT true,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "suppliers_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "suppliers_tenant_id_code_key" ON "suppliers"("tenant_id", "code");
CREATE INDEX "suppliers_tenant_id_idx" ON "suppliers"("tenant_id");

-- Items
CREATE TABLE "inventory_items" (
  "id" UUID NOT NULL,
  "tenant_id" UUID NOT NULL,
  "sku" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "category_id" UUID,
  "unit" TEXT NOT NULL DEFAULT 'pcs',
  "item_type" "InventoryItemType" NOT NULL DEFAULT 'OTHER',
  "tracking_mode" "InventoryTrackingMode" NOT NULL DEFAULT 'QUANTITY',
  "reorder_threshold" INTEGER NOT NULL DEFAULT 0,
  "preferred_supplier_id" UUID,
  "cost_minor" BIGINT NOT NULL DEFAULT 0,
  "sale_price_minor" BIGINT NOT NULL DEFAULT 0,
  "currency" TEXT NOT NULL DEFAULT 'USD',
  "notes" TEXT,
  "is_active" BOOLEAN NOT NULL DEFAULT true,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "inventory_items_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "inventory_items_tenant_id_sku_key" ON "inventory_items"("tenant_id", "sku");
CREATE INDEX "inventory_items_tenant_id_category_id_idx" ON "inventory_items"("tenant_id", "category_id");
CREATE INDEX "inventory_items_tenant_id_tracking_mode_idx" ON "inventory_items"("tenant_id", "tracking_mode");

-- Warehouses (Stores & Technician Vans)
CREATE TABLE "warehouses" (
  "id" UUID NOT NULL,
  "tenant_id" UUID NOT NULL,
  "branch_id" UUID NOT NULL,
  "name" TEXT NOT NULL,
  "code" TEXT NOT NULL,
  "type" "WarehouseType" NOT NULL DEFAULT 'BRANCH_STORE',
  "assigned_membership_id" UUID,
  "is_active" BOOLEAN NOT NULL DEFAULT true,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "warehouses_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "warehouses_tenant_id_code_key" ON "warehouses"("tenant_id", "code");
CREATE INDEX "warehouses_tenant_id_branch_id_idx" ON "warehouses"("tenant_id", "branch_id");

-- Stock Balances
CREATE TABLE "stock_balances" (
  "id" UUID NOT NULL,
  "tenant_id" UUID NOT NULL,
  "warehouse_id" UUID NOT NULL,
  "item_id" UUID NOT NULL,
  "on_hand" INTEGER NOT NULL DEFAULT 0,
  "reserved" INTEGER NOT NULL DEFAULT 0,
  "in_transit" INTEGER NOT NULL DEFAULT 0,
  "defective" INTEGER NOT NULL DEFAULT 0,
  "returned" INTEGER NOT NULL DEFAULT 0,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "stock_balances_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "stock_balances_warehouse_id_item_id_key" ON "stock_balances"("warehouse_id", "item_id");
CREATE INDEX "stock_balances_tenant_id_item_id_idx" ON "stock_balances"("tenant_id", "item_id");

-- Serialized Assets
CREATE TABLE "serialized_assets" (
  "id" UUID NOT NULL,
  "tenant_id" UUID NOT NULL,
  "item_id" UUID NOT NULL,
  "warehouse_id" UUID,
  "serial_number" TEXT NOT NULL,
  "mac_address" TEXT,
  "status" "SerialAssetStatus" NOT NULL DEFAULT 'IN_STOCK',
  "condition" "EquipmentCondition" NOT NULL DEFAULT 'NEW',
  "cost_minor" BIGINT NOT NULL DEFAULT 0,
  "notes" TEXT,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "serialized_assets_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "serialized_assets_tenant_id_item_id_serial_number_key" ON "serialized_assets"("tenant_id", "item_id", "serial_number");
CREATE INDEX "serialized_assets_tenant_id_serial_number_idx" ON "serialized_assets"("tenant_id", "serial_number");
CREATE INDEX "serialized_assets_tenant_id_warehouse_id_status_idx" ON "serialized_assets"("tenant_id", "warehouse_id", "status");

-- Stock Movements (append-only history)
CREATE TABLE "stock_movements" (
  "id" UUID NOT NULL,
  "tenant_id" UUID NOT NULL,
  "branch_id" UUID,
  "type" "StockMovementType" NOT NULL,
  "item_id" UUID NOT NULL,
  "serial_asset_id" UUID,
  "from_warehouse_id" UUID,
  "to_warehouse_id" UUID,
  "quantity" INTEGER NOT NULL,
  "unit_cost_minor" BIGINT NOT NULL DEFAULT 0,
  "reason" TEXT,
  "reference_type" TEXT,
  "reference_id" TEXT,
  "actor_user_id" UUID,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "stock_movements_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "stock_movements_tenant_id_branch_id_created_at_idx" ON "stock_movements"("tenant_id", "branch_id", "created_at" DESC);
CREATE INDEX "stock_movements_tenant_id_item_id_created_at_idx" ON "stock_movements"("tenant_id", "item_id", "created_at" DESC);
CREATE INDEX "stock_movements_tenant_id_serial_asset_id_idx" ON "stock_movements"("tenant_id", "serial_asset_id");

-- Equipment Assignments (WS-EQ-001)
CREATE TABLE "equipment_assignments" (
  "id" UUID NOT NULL,
  "tenant_id" UUID NOT NULL,
  "subscriber_id" UUID NOT NULL,
  "service_id" UUID,
  "item_id" UUID,
  "serial_asset_id" UUID,
  "external_description" TEXT,
  "external_serial" TEXT,
  "ownership_mode" "EquipmentOwnershipMode" NOT NULL,
  "sale_price_minor" BIGINT,
  "quantity" INTEGER NOT NULL DEFAULT 1,
  "status" TEXT NOT NULL DEFAULT 'ASSIGNED',
  "assigned_by_user_id" UUID,
  "assigned_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "returned_at" TIMESTAMPTZ(6),
  "return_condition" "EquipmentCondition",
  "outcome_note" TEXT,
  "journal_entry_id" UUID,
  CONSTRAINT "equipment_assignments_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "equipment_assignments_tenant_id_subscriber_id_status_idx" ON "equipment_assignments"("tenant_id", "subscriber_id", "status");
CREATE INDEX "equipment_assignments_tenant_id_serial_asset_id_idx" ON "equipment_assignments"("tenant_id", "serial_asset_id");

-- Purchase Orders
CREATE TABLE "purchase_orders" (
  "id" UUID NOT NULL,
  "tenant_id" UUID NOT NULL,
  "branch_id" UUID NOT NULL,
  "po_number" TEXT NOT NULL,
  "supplier_id" UUID NOT NULL,
  "warehouse_id" UUID NOT NULL,
  "status" "PurchaseOrderStatus" NOT NULL DEFAULT 'DRAFT',
  "currency" TEXT NOT NULL DEFAULT 'USD',
  "total_minor" BIGINT NOT NULL DEFAULT 0,
  "notes" TEXT,
  "approved_by_id" UUID,
  "approved_at" TIMESTAMPTZ(6),
  "journal_entry_id" UUID,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "purchase_orders_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "purchase_orders_tenant_id_po_number_key" ON "purchase_orders"("tenant_id", "po_number");
CREATE INDEX "purchase_orders_tenant_id_branch_id_status_idx" ON "purchase_orders"("tenant_id", "branch_id", "status");

CREATE TABLE "purchase_order_lines" (
  "id" UUID NOT NULL,
  "tenant_id" UUID NOT NULL,
  "purchase_id" UUID NOT NULL,
  "item_id" UUID NOT NULL,
  "qty_ordered" INTEGER NOT NULL,
  "qty_received" INTEGER NOT NULL DEFAULT 0,
  "unit_cost_minor" BIGINT NOT NULL,
  CONSTRAINT "purchase_order_lines_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "purchase_order_lines_tenant_id_purchase_id_idx" ON "purchase_order_lines"("tenant_id", "purchase_id");

-- Foreign Keys
ALTER TABLE "inventory_categories" ADD CONSTRAINT "inventory_categories_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "inventory_categories" ADD CONSTRAINT "inventory_categories_parent_id_fkey" FOREIGN KEY ("parent_id") REFERENCES "inventory_categories"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "suppliers" ADD CONSTRAINT "suppliers_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "inventory_items" ADD CONSTRAINT "inventory_items_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "inventory_items" ADD CONSTRAINT "inventory_items_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "inventory_categories"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "inventory_items" ADD CONSTRAINT "inventory_items_preferred_supplier_id_fkey" FOREIGN KEY ("preferred_supplier_id") REFERENCES "suppliers"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "warehouses" ADD CONSTRAINT "warehouses_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "warehouses" ADD CONSTRAINT "warehouses_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "stock_balances" ADD CONSTRAINT "stock_balances_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "stock_balances" ADD CONSTRAINT "stock_balances_warehouse_id_fkey" FOREIGN KEY ("warehouse_id") REFERENCES "warehouses"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "stock_balances" ADD CONSTRAINT "stock_balances_item_id_fkey" FOREIGN KEY ("item_id") REFERENCES "inventory_items"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "serialized_assets" ADD CONSTRAINT "serialized_assets_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "serialized_assets" ADD CONSTRAINT "serialized_assets_item_id_fkey" FOREIGN KEY ("item_id") REFERENCES "inventory_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "serialized_assets" ADD CONSTRAINT "serialized_assets_warehouse_id_fkey" FOREIGN KEY ("warehouse_id") REFERENCES "warehouses"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_item_id_fkey" FOREIGN KEY ("item_id") REFERENCES "inventory_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_serial_asset_id_fkey" FOREIGN KEY ("serial_asset_id") REFERENCES "serialized_assets"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_from_warehouse_id_fkey" FOREIGN KEY ("from_warehouse_id") REFERENCES "warehouses"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_to_warehouse_id_fkey" FOREIGN KEY ("to_warehouse_id") REFERENCES "warehouses"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "equipment_assignments" ADD CONSTRAINT "equipment_assignments_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "equipment_assignments" ADD CONSTRAINT "equipment_assignments_item_id_fkey" FOREIGN KEY ("item_id") REFERENCES "inventory_items"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "equipment_assignments" ADD CONSTRAINT "equipment_assignments_serial_asset_id_fkey" FOREIGN KEY ("serial_asset_id") REFERENCES "serialized_assets"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_supplier_id_fkey" FOREIGN KEY ("supplier_id") REFERENCES "suppliers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_warehouse_id_fkey" FOREIGN KEY ("warehouse_id") REFERENCES "warehouses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "purchase_order_lines" ADD CONSTRAINT "purchase_order_lines_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "purchase_order_lines" ADD CONSTRAINT "purchase_order_lines_purchase_id_fkey" FOREIGN KEY ("purchase_id") REFERENCES "purchase_orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "purchase_order_lines" ADD CONSTRAINT "purchase_order_lines_item_id_fkey" FOREIGN KEY ("item_id") REFERENCES "inventory_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Row-Level Security & Least-Privilege Grants for isp_app
DO $$
DECLARE
  tbl TEXT;
  inv_tables TEXT[] := ARRAY[
    'inventory_categories',
    'suppliers',
    'inventory_items',
    'warehouses',
    'stock_balances',
    'serialized_assets',
    'stock_movements',
    'equipment_assignments',
    'purchase_orders',
    'purchase_order_lines'
  ];
BEGIN
  FOREACH tbl IN ARRAY inv_tables LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %I', tbl);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I USING ("tenant_id" = app_tenant_id()) WITH CHECK ("tenant_id" = app_tenant_id())',
      tbl
    );
  END LOOP;

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'isp_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON
      "inventory_categories",
      "suppliers",
      "inventory_items",
      "warehouses",
      "stock_balances",
      "serialized_assets",
      "stock_movements",
      "equipment_assignments",
      "purchase_orders",
      "purchase_order_lines"
      TO isp_app;
  END IF;
END $$;

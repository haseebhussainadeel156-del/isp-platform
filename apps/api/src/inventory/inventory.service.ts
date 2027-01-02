import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { writeAudit } from '@isp/audit';
import type { Prisma } from '@isp/database';
import type { AuthContext } from '../common/auth-context';
import { Errors } from '../common/errors';
import { isUniqueViolation } from '../common/prisma-errors';
import { DatabaseService } from '../database/database.module';
import { LedgerService } from '../ledger/ledger.service';

// --- Schemas ---

export const createCategorySchema = z.object({
  name: z.string().trim().min(2).max(100),
  code: z.string().trim().regex(/^[A-Za-z0-9_-]{2,24}$/, 'Use 2-24 letters, digits, hyphen or underscore.'),
  parentId: z.string().uuid().nullable().optional(),
});

export const createSupplierSchema = z.object({
  name: z.string().trim().min(2).max(120),
  code: z.string().trim().regex(/^[A-Za-z0-9_-]{2,24}$/, 'Use 2-24 letters, digits, hyphen or underscore.'),
  phone: z.string().trim().max(40).nullable().optional(),
  email: z.string().trim().email().nullable().optional().or(z.literal('')),
  address: z.string().trim().max(300).nullable().optional(),
  taxNumber: z.string().trim().max(60).nullable().optional(),
  notes: z.string().trim().max(500).nullable().optional(),
});

export const createItemSchema = z.object({
  sku: z.string().trim().regex(/^[A-Za-z0-9_-]{2,32}$/, 'Use 2-32 letters, digits, hyphen or underscore.'),
  name: z.string().trim().min(2).max(150),
  categoryId: z.string().uuid().nullable().optional(),
  unit: z.string().trim().min(1).max(20).default('pcs'),
  itemType: z.enum(['ONU', 'ROUTER', 'STB', 'CABLE', 'ACCESSORY', 'OTHER']).default('OTHER'),
  trackingMode: z.enum(['QUANTITY', 'SERIAL']).default('QUANTITY'),
  reorderThreshold: z.number().int().min(0).max(100000).default(0),
  preferredSupplierId: z.string().uuid().nullable().optional(),
  costMinor: z.coerce.bigint().min(0n).default(0n),
  salePriceMinor: z.coerce.bigint().min(0n).default(0n),
  currency: z.string().trim().regex(/^[A-Z]{3}$/).default('USD'),
  notes: z.string().trim().max(500).nullable().optional(),
});

export const updateItemSchema = z
  .object({
    name: z.string().trim().min(2).max(150).optional(),
    categoryId: z.string().uuid().nullable().optional(),
    unit: z.string().trim().min(1).max(20).optional(),
    reorderThreshold: z.number().int().min(0).max(100000).optional(),
    costMinor: z.coerce.bigint().min(0n).optional(),
    salePriceMinor: z.coerce.bigint().min(0n).optional(),
    isActive: z.boolean().optional(),
    notes: z.string().trim().max(500).nullable().optional(),
  })
  .refine((v) => Object.keys(v).length > 0, 'Provide at least one field to update.');

export const createWarehouseSchema = z.object({
  name: z.string().trim().min(2).max(120),
  code: z.string().trim().regex(/^[A-Za-z0-9_-]{2,20}$/, 'Use 2-20 letters, digits, hyphen or underscore.'),
  branchId: z.string().uuid().optional(),
  type: z.enum(['MAIN', 'BRANCH_STORE', 'TECHNICIAN_VAN']).default('BRANCH_STORE'),
  assignedMembershipId: z.string().uuid().nullable().optional(),
});

export const stockAdjustSchema = z.object({
  warehouseId: z.string().uuid(),
  itemId: z.string().uuid(),
  /** Positive adds stock, negative removes stock (never below zero). */
  delta: z.number().int().refine((n) => n !== 0, 'Change must be non-zero.'),
  reason: z.string().trim().min(3, 'Provide a short reason for this stock change.').max(300),
  serialNumbers: z.array(z.string().trim().min(1).max(80)).optional(),
  unitCostMinor: z.coerce.bigint().min(0n).optional(),
});

export const stockTransferSchema = z.object({
  fromWarehouseId: z.string().uuid(),
  toWarehouseId: z.string().uuid(),
  itemId: z.string().uuid(),
  quantity: z.number().int().min(1).max(100000),
  serialAssetIds: z.array(z.string().uuid()).optional(),
  reason: z.string().trim().max(300).optional(),
});

export const assignEquipmentSchema = z.object({
  subscriberId: z.string().uuid(),
  serviceId: z.string().uuid().nullable().optional(),
  ownershipMode: z.enum(['CUSTOMER_OWN', 'SOLD_TO_CUSTOMER', 'PROVIDED_BY_ISP']),
  itemId: z.string().uuid().nullable().optional(),
  warehouseId: z.string().uuid().nullable().optional(),
  serialAssetId: z.string().uuid().nullable().optional(),
  externalDescription: z.string().trim().max(200).nullable().optional(),
  externalSerial: z.string().trim().max(80).nullable().optional(),
  quantity: z.number().int().min(1).max(1000).default(1),
  salePriceMinor: z.coerce.bigint().min(0n).nullable().optional(),
  outcomeNote: z.string().trim().max(300).nullable().optional(),
});

export const returnEquipmentSchema = z.object({
  outcome: z.enum(['RETURNED', 'WRITTEN_OFF']),
  warehouseId: z.string().uuid().optional(),
  condition: z.enum(['NEW', 'GOOD', 'USED', 'DAMAGED']).default('GOOD'),
  reason: z.string().trim().min(2).max(300),
});

export const createPurchaseOrderSchema = z.object({
  supplierId: z.string().uuid(),
  warehouseId: z.string().uuid(),
  branchId: z.string().uuid().optional(),
  currency: z.string().trim().regex(/^[A-Z]{3}$/).default('USD'),
  notes: z.string().trim().max(500).nullable().optional(),
  lines: z
    .array(
      z.object({
        itemId: z.string().uuid(),
        qtyOrdered: z.number().int().min(1).max(100000),
        unitCostMinor: z.coerce.bigint().min(0n),
      }),
    )
    .min(1),
});

export const receivePurchaseOrderSchema = z.object({
  lines: z
    .array(
      z.object({
        lineId: z.string().uuid(),
        qtyToReceive: z.number().int().min(1).max(100000),
        serialNumbers: z.array(z.string().trim().min(1).max(80)).optional(),
      }),
    )
    .min(1),
});

function serializeBigInt<T>(value: T): T {
  return JSON.parse(JSON.stringify(value, (_, v) => (typeof v === 'bigint' ? v.toString() : v))) as T;
}

@Injectable()
export class InventoryService {
  constructor(
    private readonly db: DatabaseService,
    private readonly ledger: LedgerService,
  ) {}

  private async resolveBranchIdTx(tx: Prisma.TransactionClient, auth: AuthContext, requested?: string) {
    if (auth.branchId) {
      if (requested && requested !== auth.branchId) {
        throw Errors.forbidden('BRANCH_SCOPE_EXCEEDED', 'You can only manage stock inside your own branch.');
      }
      return auth.branchId;
    }
    if (requested) {
      const b = await tx.branch.findFirst({ where: { id: requested, tenantId: auth.tenantId! }, select: { id: true } });
      if (!b) throw Errors.badRequest('BRANCH_NOT_FOUND', 'The selected branch does not exist.');
      return b.id;
    }
    const def =
      (await tx.branch.findFirst({ where: { tenantId: auth.tenantId!, code: 'HQ' }, select: { id: true } })) ??
      (await tx.branch.findFirst({ where: { tenantId: auth.tenantId! }, orderBy: { createdAt: 'asc' }, select: { id: true } }));
    if (!def) throw Errors.badRequest('BRANCH_REQUIRED', 'Choose a branch first.');
    return def.id;
  }

  private async upsertBalanceTx(
    tx: Prisma.TransactionClient,
    tenantId: string,
    warehouseId: string,
    itemId: string,
    onHandDelta: number,
  ) {
    const existing = await tx.stockBalance.findUnique({
      where: { warehouseId_itemId: { warehouseId, itemId } },
    });
    const nextOnHand = (existing?.onHand ?? 0) + onHandDelta;
    if (nextOnHand < 0) {
      throw Errors.conflict(
        'INSUFFICIENT_STOCK',
        `Not enough stock available (would drop to ${nextOnHand}). Negative stock is blocked.`,
      );
    }
    if (existing) {
      return tx.stockBalance.update({
        where: { id: existing.id },
        data: { onHand: nextOnHand },
      });
    }
    return tx.stockBalance.create({
      data: { tenantId, warehouseId, itemId, onHand: nextOnHand },
    });
  }

  // --- Categories ---

  async listCategories(auth: AuthContext) {
    return this.db.withTenant(auth.tenantId!, async (tx) => {
      const rows = await tx.inventoryCategory.findMany({
        where: { tenantId: auth.tenantId! },
        orderBy: [{ name: 'asc' }],
      });
      return { data: rows };
    });
  }

  async createCategory(auth: AuthContext, input: z.infer<typeof createCategorySchema>) {
    try {
      const created = await this.db.withTenant(auth.tenantId!, async (tx) => {
        const cat = await tx.inventoryCategory.create({
          data: {
            tenantId: auth.tenantId!,
            name: input.name,
            code: input.code.toUpperCase(),
            parentId: input.parentId ?? null,
          },
        });
        await writeAudit(tx, {
          tenantId: auth.tenantId,
          branchId: auth.branchId ?? null,
          actorType: 'USER',
          actorUserId: auth.userId,
          actorMembershipId: auth.membershipId,
          action: 'inventory.category_created',
          resourceType: 'inventory_category',
          resourceId: cat.id,
          ip: auth.ip,
          userAgent: auth.userAgent,
          correlationId: auth.requestId,
          metadata: { name: cat.name, code: cat.code },
        });
        return cat;
      });
      return { data: created };
    } catch (err) {
      if (isUniqueViolation(err)) throw Errors.conflict('CATEGORY_CODE_TAKEN', 'A category with this code already exists.');
      throw err;
    }
  }

  // --- Suppliers ---

  async listSuppliers(auth: AuthContext) {
    return this.db.withTenant(auth.tenantId!, async (tx) => {
      const rows = await tx.supplier.findMany({
        where: { tenantId: auth.tenantId! },
        orderBy: [{ name: 'asc' }],
      });
      return { data: rows };
    });
  }

  async createSupplier(auth: AuthContext, input: z.infer<typeof createSupplierSchema>) {
    try {
      const created = await this.db.withTenant(auth.tenantId!, async (tx) => {
        const sup = await tx.supplier.create({
          data: {
            tenantId: auth.tenantId!,
            name: input.name,
            code: input.code.toUpperCase(),
            phone: input.phone ?? null,
            email: input.email ? input.email : null,
            address: input.address ?? null,
            taxNumber: input.taxNumber ?? null,
            notes: input.notes ?? null,
          },
        });
        await writeAudit(tx, {
          tenantId: auth.tenantId,
          branchId: auth.branchId ?? null,
          actorType: 'USER',
          actorUserId: auth.userId,
          actorMembershipId: auth.membershipId,
          action: 'inventory.supplier_created',
          resourceType: 'supplier',
          resourceId: sup.id,
          ip: auth.ip,
          userAgent: auth.userAgent,
          correlationId: auth.requestId,
          metadata: { name: sup.name, code: sup.code },
        });
        return sup;
      });
      return { data: created };
    } catch (err) {
      if (isUniqueViolation(err)) throw Errors.conflict('SUPPLIER_CODE_TAKEN', 'A supplier with this code already exists.');
      throw err;
    }
  }

  // --- Items ---

  async listItems(auth: AuthContext) {
    return this.db.withTenant(auth.tenantId!, async (tx) => {
      const rows = await tx.inventoryItem.findMany({
        where: { tenantId: auth.tenantId! },
        include: {
          category: { select: { id: true, name: true, code: true } },
          preferredSupplier: { select: { id: true, name: true, code: true } },
        },
        orderBy: [{ name: 'asc' }],
      });
      return { data: serializeBigInt(rows) };
    });
  }

  async createItem(auth: AuthContext, input: z.infer<typeof createItemSchema>) {
    try {
      const created = await this.db.withTenant(auth.tenantId!, async (tx) => {
        const item = await tx.inventoryItem.create({
          data: {
            tenantId: auth.tenantId!,
            sku: input.sku.toUpperCase(),
            name: input.name,
            categoryId: input.categoryId ?? null,
            unit: input.unit,
            itemType: input.itemType,
            trackingMode: input.trackingMode,
            reorderThreshold: input.reorderThreshold,
            preferredSupplierId: input.preferredSupplierId ?? null,
            costMinor: input.costMinor,
            salePriceMinor: input.salePriceMinor,
            currency: input.currency,
            notes: input.notes ?? null,
          },
        });
        await writeAudit(tx, {
          tenantId: auth.tenantId,
          branchId: auth.branchId ?? null,
          actorType: 'USER',
          actorUserId: auth.userId,
          actorMembershipId: auth.membershipId,
          action: 'inventory.item_created',
          resourceType: 'inventory_item',
          resourceId: item.id,
          ip: auth.ip,
          userAgent: auth.userAgent,
          correlationId: auth.requestId,
          metadata: { sku: item.sku, name: item.name, trackingMode: item.trackingMode },
        });
        return item;
      });
      return { data: serializeBigInt(created) };
    } catch (err) {
      if (isUniqueViolation(err)) throw Errors.conflict('ITEM_SKU_TAKEN', 'An item with this SKU code already exists.');
      throw err;
    }
  }

  async updateItem(auth: AuthContext, id: string, input: z.infer<typeof updateItemSchema>) {
    return this.db.withTenant(auth.tenantId!, async (tx) => {
      const before = await tx.inventoryItem.findFirst({ where: { id, tenantId: auth.tenantId! } });
      if (!before) throw Errors.notFound('ITEM_NOT_FOUND', 'Inventory item not found.');
      const updated = await tx.inventoryItem.update({
        where: { id: before.id },
        data: {
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.categoryId !== undefined ? { categoryId: input.categoryId } : {}),
          ...(input.unit !== undefined ? { unit: input.unit } : {}),
          ...(input.reorderThreshold !== undefined ? { reorderThreshold: input.reorderThreshold } : {}),
          ...(input.costMinor !== undefined ? { costMinor: input.costMinor } : {}),
          ...(input.salePriceMinor !== undefined ? { salePriceMinor: input.salePriceMinor } : {}),
          ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
          ...(input.notes !== undefined ? { notes: input.notes } : {}),
        },
      });
      await writeAudit(tx, {
        tenantId: auth.tenantId,
        branchId: auth.branchId ?? null,
        actorType: 'USER',
        actorUserId: auth.userId,
        actorMembershipId: auth.membershipId,
        action: 'inventory.item_updated',
        resourceType: 'inventory_item',
        resourceId: updated.id,
        ip: auth.ip,
        userAgent: auth.userAgent,
        correlationId: auth.requestId,
        metadata: { sku: updated.sku, name: updated.name, isActive: updated.isActive },
      });
      return { data: serializeBigInt(updated) };
    });
  }

  // --- Warehouses (Stores & Technician Vans) ---

  async listWarehouses(auth: AuthContext, branchId?: string) {
    if (auth.branchId && branchId && branchId !== auth.branchId) {
      throw Errors.forbidden('BRANCH_SCOPE_EXCEEDED', 'You can only view stores in your own branch.');
    }
    const scopeBranch = auth.branchId ?? branchId;
    return this.db.withTenant(auth.tenantId!, async (tx) => {
      const rows = await tx.warehouse.findMany({
        where: { tenantId: auth.tenantId!, ...(scopeBranch ? { branchId: scopeBranch } : {}) },
        include: { branch: { select: { id: true, name: true, code: true } } },
        orderBy: [{ name: 'asc' }],
      });
      return { data: rows };
    });
  }

  async createWarehouse(auth: AuthContext, input: z.infer<typeof createWarehouseSchema>) {
    try {
      const created = await this.db.withTenant(auth.tenantId!, async (tx) => {
        const branchId = await this.resolveBranchIdTx(tx, auth, input.branchId);
        const wh = await tx.warehouse.create({
          data: {
            tenantId: auth.tenantId!,
            branchId,
            name: input.name,
            code: input.code.toUpperCase(),
            type: input.type,
            assignedMembershipId: input.assignedMembershipId ?? null,
          },
          include: { branch: { select: { id: true, name: true, code: true } } },
        });
        await writeAudit(tx, {
          tenantId: auth.tenantId,
          branchId: wh.branchId,
          actorType: 'USER',
          actorUserId: auth.userId,
          actorMembershipId: auth.membershipId,
          action: 'inventory.warehouse_created',
          resourceType: 'warehouse',
          resourceId: wh.id,
          ip: auth.ip,
          userAgent: auth.userAgent,
          correlationId: auth.requestId,
          metadata: { name: wh.name, code: wh.code, type: wh.type },
        });
        return wh;
      });
      return { data: created };
    } catch (err) {
      if (isUniqueViolation(err)) throw Errors.conflict('WAREHOUSE_CODE_TAKEN', 'A store or van with this code already exists.');
      throw err;
    }
  }

  // --- Stock Balances, Movements, Adjust & Transfer ---

  async listStock(auth: AuthContext, branchId?: string, warehouseId?: string) {
    if (auth.branchId && branchId && branchId !== auth.branchId) {
      throw Errors.forbidden('BRANCH_SCOPE_EXCEEDED', 'You can only view stock in your own branch.');
    }
    const scopeBranch = auth.branchId ?? branchId;
    return this.db.withTenant(auth.tenantId!, async (tx) => {
      const rows = await tx.stockBalance.findMany({
        where: {
          tenantId: auth.tenantId!,
          ...(warehouseId ? { warehouseId } : {}),
          ...(scopeBranch ? { warehouse: { branchId: scopeBranch } } : {}),
        },
        include: {
          warehouse: { select: { id: true, name: true, code: true, type: true, branchId: true } },
          item: {
            select: {
              id: true,
              sku: true,
              name: true,
              unit: true,
              itemType: true,
              trackingMode: true,
              reorderThreshold: true,
              costMinor: true,
              salePriceMinor: true,
              currency: true,
            },
          },
        },
        orderBy: [{ updatedAt: 'desc' }],
      });
      return {
        data: serializeBigInt(
          rows.map((r) => ({
            ...r,
            available: r.onHand - r.reserved,
            lowStock: r.item.reorderThreshold > 0 && r.onHand - r.reserved <= r.item.reorderThreshold,
          })),
        ),
      };
    });
  }

  async listMovements(auth: AuthContext, branchId?: string, limit = 100) {
    if (auth.branchId && branchId && branchId !== auth.branchId) {
      throw Errors.forbidden('BRANCH_SCOPE_EXCEEDED', 'You can only view movements in your own branch.');
    }
    const scopeBranch = auth.branchId ?? branchId;
    return this.db.withTenant(auth.tenantId!, async (tx) => {
      const rows = await tx.stockMovement.findMany({
        where: { tenantId: auth.tenantId!, ...(scopeBranch ? { branchId: scopeBranch } : {}) },
        include: {
          item: { select: { id: true, sku: true, name: true, unit: true } },
          serialAsset: { select: { id: true, serialNumber: true } },
          fromWarehouse: { select: { id: true, name: true, code: true } },
          toWarehouse: { select: { id: true, name: true, code: true } },
        },
        orderBy: [{ createdAt: 'desc' }],
        take: Math.min(Math.max(1, limit), 200),
      });
      return { data: serializeBigInt(rows) };
    });
  }

  async listSerials(auth: AuthContext, q?: string, warehouseId?: string) {
    return this.db.withTenant(auth.tenantId!, async (tx) => {
      const rows = await tx.serializedAsset.findMany({
        where: {
          tenantId: auth.tenantId!,
          ...(warehouseId ? { warehouseId } : {}),
          ...(auth.branchId ? { warehouse: { branchId: auth.branchId } } : {}),
          ...(q
            ? {
                OR: [
                  { serialNumber: { contains: q, mode: 'insensitive' } },
                  { macAddress: { contains: q, mode: 'insensitive' } },
                ],
              }
            : {}),
        },
        include: {
          item: { select: { id: true, sku: true, name: true, itemType: true } },
          warehouse: { select: { id: true, name: true, code: true, branchId: true } },
        },
        orderBy: [{ updatedAt: 'desc' }],
        take: 150,
      });
      return { data: serializeBigInt(rows) };
    });
  }

  async adjustStock(auth: AuthContext, input: z.infer<typeof stockAdjustSchema>) {
    return this.db.withTenant(auth.tenantId!, async (tx) => {
      const wh = await tx.warehouse.findFirst({
        where: { id: input.warehouseId, tenantId: auth.tenantId!, ...(auth.branchId ? { branchId: auth.branchId } : {}) },
      });
      if (!wh) throw Errors.notFound('WAREHOUSE_NOT_FOUND', 'Store or van not found.');
      const item = await tx.inventoryItem.findFirst({ where: { id: input.itemId, tenantId: auth.tenantId! } });
      if (!item) throw Errors.notFound('ITEM_NOT_FOUND', 'Inventory item not found.');

      const unitCost = input.unitCostMinor ?? item.costMinor;

      if (item.trackingMode === 'SERIAL' && input.delta > 0) {
        const serials = (input.serialNumbers ?? []).map((s) => s.trim()).filter(Boolean);
        if (serials.length !== input.delta) {
          throw Errors.validation(`Enter exactly ${input.delta} serial number(s) for this item.`);
        }
        for (const sn of serials) {
          const asset = await tx.serializedAsset.create({
            data: {
              tenantId: auth.tenantId!,
              itemId: item.id,
              warehouseId: wh.id,
              serialNumber: sn,
              status: 'IN_STOCK',
              condition: 'NEW',
              costMinor: unitCost,
            },
          });
          await tx.stockMovement.create({
            data: {
              tenantId: auth.tenantId!,
              branchId: wh.branchId,
              type: 'ADJUSTMENT',
              itemId: item.id,
              serialAssetId: asset.id,
              toWarehouseId: wh.id,
              quantity: 1,
              unitCostMinor: unitCost,
              reason: input.reason,
              actorUserId: auth.userId,
            },
          });
        }
      } else {
        await tx.stockMovement.create({
          data: {
            tenantId: auth.tenantId!,
            branchId: wh.branchId,
            type: 'ADJUSTMENT',
            itemId: item.id,
            fromWarehouseId: input.delta < 0 ? wh.id : null,
            toWarehouseId: input.delta > 0 ? wh.id : null,
            quantity: Math.abs(input.delta),
            unitCostMinor: unitCost,
            reason: input.reason,
            actorUserId: auth.userId,
          },
        });
      }

      const balance = await this.upsertBalanceTx(tx, auth.tenantId!, wh.id, item.id, input.delta);
      await writeAudit(tx, {
        tenantId: auth.tenantId,
        branchId: wh.branchId,
        actorType: 'USER',
        actorUserId: auth.userId,
        actorMembershipId: auth.membershipId,
        action: 'inventory.stock_adjusted',
        resourceType: 'stock_balance',
        resourceId: balance.id,
        ip: auth.ip,
        userAgent: auth.userAgent,
        correlationId: auth.requestId,
        metadata: { warehouse: wh.code, sku: item.sku, delta: input.delta, reason: input.reason },
      });
      return { data: serializeBigInt(balance) };
    });
  }

  async transferStock(auth: AuthContext, input: z.infer<typeof stockTransferSchema>) {
    if (input.fromWarehouseId === input.toWarehouseId) {
      throw Errors.validation('Source and destination stores must be different.');
    }
    return this.db.withTenant(auth.tenantId!, async (tx) => {
      const [fromWh, toWh, item] = await Promise.all([
        tx.warehouse.findFirst({
          where: {
            id: input.fromWarehouseId,
            tenantId: auth.tenantId!,
            ...(auth.branchId ? { branchId: auth.branchId } : {}),
          },
        }),
        tx.warehouse.findFirst({ where: { id: input.toWarehouseId, tenantId: auth.tenantId! } }),
        tx.inventoryItem.findFirst({ where: { id: input.itemId, tenantId: auth.tenantId! } }),
      ]);
      if (!fromWh) throw Errors.notFound('WAREHOUSE_NOT_FOUND', 'Source store not found.');
      if (!toWh) throw Errors.notFound('WAREHOUSE_NOT_FOUND', 'Destination store not found.');
      if (!item) throw Errors.notFound('ITEM_NOT_FOUND', 'Inventory item not found.');

      if (item.trackingMode === 'SERIAL') {
        const ids = input.serialAssetIds ?? [];
        if (ids.length !== input.quantity) {
          throw Errors.validation(`Select ${input.quantity} serial unit(s) to transfer.`);
        }
        for (const assetId of ids) {
          const asset = await tx.serializedAsset.findFirst({
            where: { id: assetId, tenantId: auth.tenantId!, itemId: item.id, warehouseId: fromWh.id, status: 'IN_STOCK' },
          });
          if (!asset) throw Errors.conflict('SERIAL_NOT_AVAILABLE', 'One of the selected serial units is not in stock at the source store.');
          await tx.serializedAsset.update({ where: { id: asset.id }, data: { warehouseId: toWh.id } });
          await tx.stockMovement.create({
            data: {
              tenantId: auth.tenantId!,
              branchId: fromWh.branchId,
              type: 'TRANSFER_OUT',
              itemId: item.id,
              serialAssetId: asset.id,
              fromWarehouseId: fromWh.id,
              toWarehouseId: toWh.id,
              quantity: 1,
              unitCostMinor: asset.costMinor,
              reason: input.reason ?? `Transfer ${fromWh.code} → ${toWh.code}`,
              actorUserId: auth.userId,
            },
          });
          await tx.stockMovement.create({
            data: {
              tenantId: auth.tenantId!,
              branchId: toWh.branchId,
              type: 'TRANSFER_IN',
              itemId: item.id,
              serialAssetId: asset.id,
              fromWarehouseId: fromWh.id,
              toWarehouseId: toWh.id,
              quantity: 1,
              unitCostMinor: asset.costMinor,
              reason: input.reason ?? `Transfer ${fromWh.code} → ${toWh.code}`,
              actorUserId: auth.userId,
            },
          });
        }
      } else {
        await tx.stockMovement.create({
          data: {
            tenantId: auth.tenantId!,
            branchId: fromWh.branchId,
            type: 'TRANSFER_OUT',
            itemId: item.id,
            fromWarehouseId: fromWh.id,
            toWarehouseId: toWh.id,
            quantity: input.quantity,
            unitCostMinor: item.costMinor,
            reason: input.reason ?? `Transfer ${fromWh.code} → ${toWh.code}`,
            actorUserId: auth.userId,
          },
        });
        await tx.stockMovement.create({
          data: {
            tenantId: auth.tenantId!,
            branchId: toWh.branchId,
            type: 'TRANSFER_IN',
            itemId: item.id,
            fromWarehouseId: fromWh.id,
            toWarehouseId: toWh.id,
            quantity: input.quantity,
            unitCostMinor: item.costMinor,
            reason: input.reason ?? `Transfer ${fromWh.code} → ${toWh.code}`,
            actorUserId: auth.userId,
          },
        });
      }

      await this.upsertBalanceTx(tx, auth.tenantId!, fromWh.id, item.id, -input.quantity);
      const destBalance = await this.upsertBalanceTx(tx, auth.tenantId!, toWh.id, item.id, input.quantity);

      await writeAudit(tx, {
        tenantId: auth.tenantId,
        branchId: fromWh.branchId,
        actorType: 'USER',
        actorUserId: auth.userId,
        actorMembershipId: auth.membershipId,
        action: 'inventory.stock_transferred',
        resourceType: 'stock_balance',
        resourceId: destBalance.id,
        ip: auth.ip,
        userAgent: auth.userAgent,
        correlationId: auth.requestId,
        metadata: { from: fromWh.code, to: toWh.code, sku: item.sku, quantity: input.quantity },
      });
      return { data: serializeBigInt(destBalance) };
    });
  }

  // --- Customer Equipment Assignment (WS-EQ-001 & WS-REV-002) ---

  async listSubscriberEquipment(auth: AuthContext, subscriberId: string) {
    return this.db.withTenant(auth.tenantId!, async (tx) => {
      const rows = await tx.equipmentAssignment.findMany({
        where: { tenantId: auth.tenantId!, subscriberId },
        include: {
          item: { select: { id: true, sku: true, name: true, itemType: true, unit: true, currency: true } },
          serialAsset: { select: { id: true, serialNumber: true, macAddress: true, status: true, condition: true } },
        },
        orderBy: [{ assignedAt: 'desc' }],
      });
      return { data: serializeBigInt(rows) };
    });
  }

  async assignEquipment(auth: AuthContext, input: z.infer<typeof assignEquipmentSchema>) {
    return this.db.withTenant(auth.tenantId!, async (tx) => {
      const sub = await tx.subscriber.findFirst({
        where: {
          id: input.subscriberId,
          tenantId: auth.tenantId!,
          ...(auth.branchId ? { branchId: auth.branchId } : {}),
        },
        select: { id: true, displayName: true, branchId: true },
      });
      if (!sub) throw Errors.notFound('SUBSCRIBER_NOT_FOUND', 'Customer not found.');

      let journalEntryId: string | null = null;

      if (input.ownershipMode === 'CUSTOMER_OWN') {
        const created = await tx.equipmentAssignment.create({
          data: {
            tenantId: auth.tenantId!,
            subscriberId: sub.id,
            serviceId: input.serviceId ?? null,
            ownershipMode: 'CUSTOMER_OWN',
            externalDescription: input.externalDescription ?? 'Customer-owned router/ONU',
            externalSerial: input.externalSerial ?? null,
            quantity: input.quantity,
            status: 'ASSIGNED',
            assignedByUserId: auth.userId,
            outcomeNote: input.outcomeNote ?? null,
          },
        });
        await writeAudit(tx, {
          tenantId: auth.tenantId,
          branchId: sub.branchId ?? auth.branchId ?? null,
          actorType: 'USER',
          actorUserId: auth.userId,
          actorMembershipId: auth.membershipId,
          action: 'inventory.equipment_assigned',
          resourceType: 'equipment_assignment',
          resourceId: created.id,
          ip: auth.ip,
          userAgent: auth.userAgent,
          correlationId: auth.requestId,
          metadata: { subscriberId: sub.id, ownershipMode: 'CUSTOMER_OWN' },
        });
        return { data: serializeBigInt(created) };
      }

      if (!input.itemId || !input.warehouseId) {
        throw Errors.validation('Select both a store and an inventory item.');
      }
      const [item, wh] = await Promise.all([
        tx.inventoryItem.findFirst({ where: { id: input.itemId, tenantId: auth.tenantId! } }),
        tx.warehouse.findFirst({
          where: { id: input.warehouseId, tenantId: auth.tenantId!, ...(auth.branchId ? { branchId: auth.branchId } : {}) },
        }),
      ]);
      if (!item) throw Errors.notFound('ITEM_NOT_FOUND', 'Inventory item not found.');
      if (!wh) throw Errors.notFound('WAREHOUSE_NOT_FOUND', 'Store not found.');

      let unitCost = item.costMinor;
      let resolvedSerialId: string | null = null;
      if (item.trackingMode === 'SERIAL') {
        if (!input.serialAssetId) throw Errors.validation('Pick a serial number for this item.');
        const asset = await tx.serializedAsset.findFirst({
          where: { id: input.serialAssetId, tenantId: auth.tenantId!, itemId: item.id, warehouseId: wh.id, status: 'IN_STOCK' },
        });
        if (!asset) throw Errors.conflict('SERIAL_NOT_AVAILABLE', 'Selected serial unit is not available in this store.');
        unitCost = asset.costMinor;
        resolvedSerialId = asset.id;
        await tx.serializedAsset.update({
          where: { id: asset.id },
          data: {
            status: input.ownershipMode === 'SOLD_TO_CUSTOMER' ? 'SOLD' : 'DEPLOYED',
            warehouseId: null,
          },
        });
      }

      const qty = item.trackingMode === 'SERIAL' ? 1 : input.quantity;
      await this.upsertBalanceTx(tx, auth.tenantId!, wh.id, item.id, -qty);

      const moveType = input.ownershipMode === 'SOLD_TO_CUSTOMER' ? 'SALE' : 'INSTALLATION';
      await tx.stockMovement.create({
        data: {
          tenantId: auth.tenantId!,
          branchId: wh.branchId,
          type: moveType,
          itemId: item.id,
          serialAssetId: resolvedSerialId,
          fromWarehouseId: wh.id,
          quantity: qty,
          unitCostMinor: unitCost,
          reason: `${input.ownershipMode === 'SOLD_TO_CUSTOMER' ? 'Sold' : 'Provided'} to ${sub.displayName}`,
          referenceType: 'subscriber',
          referenceId: sub.id,
          actorUserId: auth.userId,
        },
      });

      const salePrice = input.salePriceMinor ?? (input.ownershipMode === 'SOLD_TO_CUSTOMER' ? item.salePriceMinor * BigInt(qty) : 0n);
      const totalCost = unitCost * BigInt(qty);

      if (input.ownershipMode === 'SOLD_TO_CUSTOMER' && (salePrice > 0n || totalCost > 0n)) {
        const lines: Array<{ accountCode: string; debitMinor: bigint; creditMinor: bigint; subscriberId: string; memo: string }> = [];
        if (salePrice > 0n) {
          lines.push({ accountCode: '1100', debitMinor: salePrice, creditMinor: 0n, subscriberId: sub.id, memo: `Equipment sale: ${item.name}` });
          lines.push({ accountCode: '4300', debitMinor: 0n, creditMinor: salePrice, subscriberId: sub.id, memo: `Equipment sale: ${item.name}` });
        }
        if (totalCost > 0n) {
          lines.push({ accountCode: '5300', debitMinor: totalCost, creditMinor: 0n, subscriberId: sub.id, memo: `Equipment cost: ${item.name}` });
          lines.push({ accountCode: '1300', debitMinor: 0n, creditMinor: totalCost, subscriberId: sub.id, memo: `Equipment cost: ${item.name}` });
        }
        const { entry } = await this.ledger.postJournalTx(tx, {
          tenantId: auth.tenantId!,
          branchId: wh.branchId,
          postingDate: new Date(),
          sourceType: 'EQUIPMENT_SALE',
          sourceId: sub.id,
          postingKey: `eqsale:${sub.id}:${item.id}:${resolvedSerialId ?? Date.now()}`,
          currency: item.currency,
          description: `Equipment sold to ${sub.displayName}: ${item.name} × ${qty}`,
          lines,
          actorUserId: auth.userId,
        });
        journalEntryId = entry.id;
      }

      const created = await tx.equipmentAssignment.create({
        data: {
          tenantId: auth.tenantId!,
          subscriberId: sub.id,
          serviceId: input.serviceId ?? null,
          itemId: item.id,
          serialAssetId: resolvedSerialId,
          ownershipMode: input.ownershipMode,
          salePriceMinor: input.ownershipMode === 'SOLD_TO_CUSTOMER' ? salePrice : null,
          quantity: qty,
          status: 'ASSIGNED',
          assignedByUserId: auth.userId,
          outcomeNote: input.outcomeNote ?? null,
          journalEntryId,
        },
        include: {
          item: { select: { id: true, sku: true, name: true, itemType: true, unit: true, currency: true } },
          serialAsset: { select: { id: true, serialNumber: true, macAddress: true, status: true, condition: true } },
        },
      });

      await writeAudit(tx, {
        tenantId: auth.tenantId,
        branchId: wh.branchId,
        actorType: 'USER',
        actorUserId: auth.userId,
        actorMembershipId: auth.membershipId,
        action: 'inventory.equipment_assigned',
        resourceType: 'equipment_assignment',
        resourceId: created.id,
        ip: auth.ip,
        userAgent: auth.userAgent,
        correlationId: auth.requestId,
        metadata: { subscriberId: sub.id, sku: item.sku, ownershipMode: input.ownershipMode, quantity: qty },
      });
      return { data: serializeBigInt(created) };
    });
  }

  async resolveEquipmentReturn(auth: AuthContext, assignmentId: string, input: z.infer<typeof returnEquipmentSchema>) {
    return this.db.withTenant(auth.tenantId!, async (tx) => {
      const assignment = await tx.equipmentAssignment.findFirst({
        where: { id: assignmentId, tenantId: auth.tenantId! },
        include: { item: true, serialAsset: true },
      });
      if (!assignment) throw Errors.notFound('ASSIGNMENT_NOT_FOUND', 'Equipment record not found.');
      if (assignment.status !== 'ASSIGNED') {
        throw Errors.conflict('ALREADY_RESOLVED', 'This equipment has already been marked returned or written off.');
      }

      if (input.outcome === 'RETURNED') {
        if (assignment.ownershipMode === 'CUSTOMER_OWN') {
          throw Errors.conflict('CUSTOMER_OWNED_NO_STOCK', 'Customer-owned equipment does not return to company stock.');
        }
        if (!assignment.itemId || !input.warehouseId) {
          throw Errors.validation('Choose the store receiving this returned equipment.');
        }
        const wh = await tx.warehouse.findFirst({
          where: { id: input.warehouseId, tenantId: auth.tenantId!, ...(auth.branchId ? { branchId: auth.branchId } : {}) },
        });
        if (!wh) throw Errors.notFound('WAREHOUSE_NOT_FOUND', 'Store not found.');

        await this.upsertBalanceTx(tx, auth.tenantId!, wh.id, assignment.itemId, assignment.quantity);
        if (assignment.serialAssetId) {
          await tx.serializedAsset.update({
            where: { id: assignment.serialAssetId },
            data: { status: 'IN_STOCK', warehouseId: wh.id, condition: input.condition },
          });
        }
        await tx.stockMovement.create({
          data: {
            tenantId: auth.tenantId!,
            branchId: wh.branchId,
            type: 'RETURN',
            itemId: assignment.itemId,
            serialAssetId: assignment.serialAssetId,
            toWarehouseId: wh.id,
            quantity: assignment.quantity,
            unitCostMinor: assignment.serialAsset?.costMinor ?? assignment.item?.costMinor ?? 0n,
            reason: input.reason,
            referenceType: 'equipment_assignment',
            referenceId: assignment.id,
            actorUserId: auth.userId,
          },
        });
      } else if (assignment.ownershipMode !== 'CUSTOMER_OWN' && assignment.itemId) {
        const unitCost = assignment.serialAsset?.costMinor ?? assignment.item?.costMinor ?? 0n;
        if (assignment.serialAssetId) {
          await tx.serializedAsset.update({
            where: { id: assignment.serialAssetId },
            data: { status: 'WRITTEN_OFF' },
          });
        }
        await tx.stockMovement.create({
          data: {
            tenantId: auth.tenantId!,
            branchId: auth.branchId ?? null,
            type: 'WRITE_OFF',
            itemId: assignment.itemId,
            serialAssetId: assignment.serialAssetId,
            quantity: assignment.quantity,
            unitCostMinor: unitCost,
            reason: input.reason,
            referenceType: 'equipment_assignment',
            referenceId: assignment.id,
            actorUserId: auth.userId,
          },
        });
        const totalCost = unitCost * BigInt(assignment.quantity);
        if (totalCost > 0n) {
          await this.ledger.postJournalTx(tx, {
            tenantId: auth.tenantId!,
            branchId: auth.branchId ?? null,
            postingDate: new Date(),
            sourceType: 'EQUIPMENT_WRITE_OFF',
            sourceId: assignment.id,
            postingKey: `eqwo:${assignment.id}`,
            currency: assignment.item?.currency ?? 'USD',
            description: `Equipment written off (${input.reason})`,
            lines: [
              { accountCode: '5300', debitMinor: totalCost, creditMinor: 0n, subscriberId: assignment.subscriberId, memo: input.reason },
              { accountCode: '1300', debitMinor: 0n, creditMinor: totalCost, subscriberId: assignment.subscriberId, memo: input.reason },
            ],
            actorUserId: auth.userId,
          });
        }
      }

      const updated = await tx.equipmentAssignment.update({
        where: { id: assignment.id },
        data: {
          status: input.outcome,
          returnedAt: new Date(),
          returnCondition: input.outcome === 'RETURNED' ? input.condition : null,
          outcomeNote: input.reason,
        },
      });
      await writeAudit(tx, {
        tenantId: auth.tenantId,
        branchId: auth.branchId ?? null,
        actorType: 'USER',
        actorUserId: auth.userId,
        actorMembershipId: auth.membershipId,
        action: input.outcome === 'RETURNED' ? 'inventory.equipment_returned' : 'inventory.equipment_written_off',
        resourceType: 'equipment_assignment',
        resourceId: updated.id,
        ip: auth.ip,
        userAgent: auth.userAgent,
        correlationId: auth.requestId,
        metadata: { outcome: input.outcome, reason: input.reason },
      });
      return { data: serializeBigInt(updated) };
    });
  }

  // --- Purchase Orders ---

  async listPurchaseOrders(auth: AuthContext, branchId?: string) {
    if (auth.branchId && branchId && branchId !== auth.branchId) {
      throw Errors.forbidden('BRANCH_SCOPE_EXCEEDED', 'You can only view purchase orders in your own branch.');
    }
    const scopeBranch = auth.branchId ?? branchId;
    return this.db.withTenant(auth.tenantId!, async (tx) => {
      const rows = await tx.purchaseOrder.findMany({
        where: { tenantId: auth.tenantId!, ...(scopeBranch ? { branchId: scopeBranch } : {}) },
        include: {
          supplier: { select: { id: true, name: true, code: true } },
          warehouse: { select: { id: true, name: true, code: true } },
          branch: { select: { id: true, name: true, code: true } },
          lines: { include: { item: { select: { id: true, sku: true, name: true, trackingMode: true } } } },
        },
        orderBy: [{ createdAt: 'desc' }],
      });
      return { data: serializeBigInt(rows) };
    });
  }

  async createPurchaseOrder(auth: AuthContext, input: z.infer<typeof createPurchaseOrderSchema>) {
    return this.db.withTenant(auth.tenantId!, async (tx) => {
      const branchId = await this.resolveBranchIdTx(tx, auth, input.branchId);
      const wh = await tx.warehouse.findFirst({ where: { id: input.warehouseId, tenantId: auth.tenantId! } });
      if (!wh) throw Errors.notFound('WAREHOUSE_NOT_FOUND', 'Store not found.');
      const totalMinor = input.lines.reduce((sum, l) => sum + l.unitCostMinor * BigInt(l.qtyOrdered), 0n);
      const poNumber = await this.ledger.nextSequenceTx(tx, auth.tenantId!, 'PO', new Date().getUTCFullYear());

      const created = await tx.purchaseOrder.create({
        data: {
          tenantId: auth.tenantId!,
          branchId,
          poNumber,
          supplierId: input.supplierId,
          warehouseId: input.warehouseId,
          status: 'DRAFT',
          currency: input.currency,
          totalMinor,
          notes: input.notes ?? null,
          lines: {
            create: input.lines.map((l) => ({
              tenantId: auth.tenantId!,
              itemId: l.itemId,
              qtyOrdered: l.qtyOrdered,
              unitCostMinor: l.unitCostMinor,
            })),
          },
        },
        include: { lines: true },
      });
      await writeAudit(tx, {
        tenantId: auth.tenantId,
        branchId,
        actorType: 'USER',
        actorUserId: auth.userId,
        actorMembershipId: auth.membershipId,
        action: 'inventory.po_created',
        resourceType: 'purchase_order',
        resourceId: created.id,
        ip: auth.ip,
        userAgent: auth.userAgent,
        correlationId: auth.requestId,
        metadata: { poNumber, totalMinor: totalMinor.toString() },
      });
      return { data: serializeBigInt(created) };
    });
  }

  async approvePurchaseOrder(auth: AuthContext, id: string) {
    return this.db.withTenant(auth.tenantId!, async (tx) => {
      const po = await tx.purchaseOrder.findFirst({ where: { id, tenantId: auth.tenantId! } });
      if (!po) throw Errors.notFound('PO_NOT_FOUND', 'Purchase order not found.');
      if (po.status !== 'DRAFT') throw Errors.conflict('PO_NOT_DRAFT', 'Only draft purchase orders can be approved.');
      const updated = await tx.purchaseOrder.update({
        where: { id: po.id },
        data: { status: 'APPROVED', approvedById: auth.userId, approvedAt: new Date() },
      });
      await writeAudit(tx, {
        tenantId: auth.tenantId,
        branchId: po.branchId,
        actorType: 'USER',
        actorUserId: auth.userId,
        actorMembershipId: auth.membershipId,
        action: 'inventory.po_approved',
        resourceType: 'purchase_order',
        resourceId: updated.id,
        ip: auth.ip,
        userAgent: auth.userAgent,
        correlationId: auth.requestId,
        metadata: { poNumber: po.poNumber },
      });
      return { data: serializeBigInt(updated) };
    });
  }

  async receivePurchaseOrder(auth: AuthContext, id: string, input: z.infer<typeof receivePurchaseOrderSchema>) {
    return this.db.withTenant(auth.tenantId!, async (tx) => {
      const po = await tx.purchaseOrder.findFirst({
        where: { id, tenantId: auth.tenantId!, ...(auth.branchId ? { branchId: auth.branchId } : {}) },
        include: { lines: { include: { item: true } } },
      });
      if (!po) throw Errors.notFound('PO_NOT_FOUND', 'Purchase order not found.');
      if (po.status !== 'APPROVED' && po.status !== 'PARTIALLY_RECEIVED') {
        throw Errors.conflict('PO_NOT_APPROVED', 'Approve this purchase order before receiving stock.');
      }

      let receiptValue = 0n;
      for (const reqLine of input.lines) {
        const poLine = po.lines.find((l) => l.id === reqLine.lineId);
        if (!poLine) throw Errors.badRequest('PO_LINE_NOT_FOUND', 'Purchase order line not found.');
        const remaining = poLine.qtyOrdered - poLine.qtyReceived;
        if (reqLine.qtyToReceive > remaining) {
          throw Errors.conflict('PO_OVER_RECEIVE', `Cannot receive more than remaining (${remaining}) for ${poLine.item.name}.`);
        }

        if (poLine.item.trackingMode === 'SERIAL') {
          const serials = (reqLine.serialNumbers ?? []).map((s) => s.trim()).filter(Boolean);
          if (serials.length !== reqLine.qtyToReceive) {
            throw Errors.validation(`Enter ${reqLine.qtyToReceive} serial number(s) for ${poLine.item.name}.`);
          }
          for (const sn of serials) {
            const asset = await tx.serializedAsset.create({
              data: {
                tenantId: auth.tenantId!,
                itemId: poLine.itemId,
                warehouseId: po.warehouseId,
                serialNumber: sn,
                status: 'IN_STOCK',
                condition: 'NEW',
                costMinor: poLine.unitCostMinor,
              },
            });
            await tx.stockMovement.create({
              data: {
                tenantId: auth.tenantId!,
                branchId: po.branchId,
                type: 'RECEIPT',
                itemId: poLine.itemId,
                serialAssetId: asset.id,
                toWarehouseId: po.warehouseId,
                quantity: 1,
                unitCostMinor: poLine.unitCostMinor,
                reason: `Received PO ${po.poNumber}`,
                referenceType: 'purchase_order',
                referenceId: po.id,
                actorUserId: auth.userId,
              },
            });
          }
        } else {
          await tx.stockMovement.create({
            data: {
              tenantId: auth.tenantId!,
              branchId: po.branchId,
              type: 'RECEIPT',
              itemId: poLine.itemId,
              toWarehouseId: po.warehouseId,
              quantity: reqLine.qtyToReceive,
              unitCostMinor: poLine.unitCostMinor,
              reason: `Received PO ${po.poNumber}`,
              referenceType: 'purchase_order',
              referenceId: po.id,
              actorUserId: auth.userId,
            },
          });
        }

        await this.upsertBalanceTx(tx, auth.tenantId!, po.warehouseId, poLine.itemId, reqLine.qtyToReceive);
        await tx.purchaseOrderLine.update({
          where: { id: poLine.id },
          data: { qtyReceived: { increment: reqLine.qtyToReceive } },
        });
        receiptValue += poLine.unitCostMinor * BigInt(reqLine.qtyToReceive);
      }

      const freshLines = await tx.purchaseOrderLine.findMany({ where: { purchaseId: po.id } });
      const allDone = freshLines.every((l) => l.qtyReceived >= l.qtyOrdered);
      const nextStatus = allDone ? 'RECEIVED' : 'PARTIALLY_RECEIVED';

      let journalEntryId = po.journalEntryId;
      if (receiptValue > 0n) {
        const { entry } = await this.ledger.postJournalTx(tx, {
          tenantId: auth.tenantId!,
          branchId: po.branchId,
          postingDate: new Date(),
          sourceType: 'INVENTORY_RECEIPT',
          sourceId: po.id,
          postingKey: `po-rcpt:${po.id}:${Date.now()}`,
          currency: po.currency,
          description: `Stock received from PO ${po.poNumber}`,
          lines: [
            { accountCode: '1300', debitMinor: receiptValue, creditMinor: 0n, memo: `PO ${po.poNumber}` },
            { accountCode: '2300', debitMinor: 0n, creditMinor: receiptValue, memo: `PO ${po.poNumber}` },
          ],
          actorUserId: auth.userId,
        });
        journalEntryId = entry.id;
      }

      const updated = await tx.purchaseOrder.update({
        where: { id: po.id },
        data: { status: nextStatus, journalEntryId },
      });
      await writeAudit(tx, {
        tenantId: auth.tenantId,
        branchId: po.branchId,
        actorType: 'USER',
        actorUserId: auth.userId,
        actorMembershipId: auth.membershipId,
        action: 'inventory.po_received',
        resourceType: 'purchase_order',
        resourceId: updated.id,
        ip: auth.ip,
        userAgent: auth.userAgent,
        correlationId: auth.requestId,
        metadata: { poNumber: po.poNumber, status: nextStatus, receiptValue: receiptValue.toString() },
      });
      return { data: serializeBigInt(updated) };
    });
  }
}

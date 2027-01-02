import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiCookieAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import type { AuthContext } from '../common/auth-context';
import { CurrentAuth, RequirePermission } from '../common/decorators';
import { parseWith } from '../common/zod';
import {
  InventoryService,
  assignEquipmentSchema,
  createCategorySchema,
  createItemSchema,
  createPurchaseOrderSchema,
  createSupplierSchema,
  createWarehouseSchema,
  receivePurchaseOrderSchema,
  returnEquipmentSchema,
  stockAdjustSchema,
  stockTransferSchema,
  updateItemSchema,
} from './inventory.service';

@ApiTags('Inventory & Equipment')
@ApiCookieAuth('isp_session')
@Controller('inventory')
export class InventoryController {
  constructor(private readonly inv: InventoryService) {}

  @Get('categories')
  @RequirePermission('inventory.item.read')
  listCategories(@CurrentAuth() auth: AuthContext) {
    return this.inv.listCategories(auth);
  }

  @Post('categories')
  @RequirePermission('inventory.item.manage')
  createCategory(@CurrentAuth() auth: AuthContext, @Body() body: unknown) {
    return this.inv.createCategory(auth, parseWith(createCategorySchema, body));
  }

  @Get('suppliers')
  @RequirePermission('inventory.purchase.read')
  listSuppliers(@CurrentAuth() auth: AuthContext) {
    return this.inv.listSuppliers(auth);
  }

  @Post('suppliers')
  @RequirePermission('inventory.item.manage')
  createSupplier(@CurrentAuth() auth: AuthContext, @Body() body: unknown) {
    return this.inv.createSupplier(auth, parseWith(createSupplierSchema, body));
  }

  @Get('items')
  @RequirePermission('inventory.item.read')
  listItems(@CurrentAuth() auth: AuthContext) {
    return this.inv.listItems(auth);
  }

  @Post('items')
  @RequirePermission('inventory.item.manage')
  createItem(@CurrentAuth() auth: AuthContext, @Body() body: unknown) {
    return this.inv.createItem(auth, parseWith(createItemSchema, body));
  }

  @Patch('items/:id')
  @RequirePermission('inventory.item.manage')
  updateItem(
    @CurrentAuth() auth: AuthContext,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: unknown,
  ) {
    return this.inv.updateItem(auth, id, parseWith(updateItemSchema, body));
  }

  @Get('warehouses')
  @RequirePermission('inventory.stock.read')
  listWarehouses(@CurrentAuth() auth: AuthContext, @Query('branchId') branchId?: string) {
    const parsed = branchId ? parseWith(z.string().uuid(), branchId) : undefined;
    return this.inv.listWarehouses(auth, parsed);
  }

  @Post('warehouses')
  @RequirePermission('inventory.item.manage')
  createWarehouse(@CurrentAuth() auth: AuthContext, @Body() body: unknown) {
    return this.inv.createWarehouse(auth, parseWith(createWarehouseSchema, body));
  }

  @Get('stock')
  @RequirePermission('inventory.stock.read')
  listStock(
    @CurrentAuth() auth: AuthContext,
    @Query('branchId') branchId?: string,
    @Query('warehouseId') warehouseId?: string,
  ) {
    return this.inv.listStock(
      auth,
      branchId ? parseWith(z.string().uuid(), branchId) : undefined,
      warehouseId ? parseWith(z.string().uuid(), warehouseId) : undefined,
    );
  }

  @Get('movements')
  @RequirePermission('inventory.stock.read')
  listMovements(
    @CurrentAuth() auth: AuthContext,
    @Query('branchId') branchId?: string,
    @Query('limit') limit?: string,
  ) {
    const parsedLimit = limit ? Number(limit) : 100;
    return this.inv.listMovements(
      auth,
      branchId ? parseWith(z.string().uuid(), branchId) : undefined,
      Number.isFinite(parsedLimit) ? parsedLimit : 100,
    );
  }

  @Get('serials')
  @RequirePermission('inventory.stock.read')
  listSerials(
    @CurrentAuth() auth: AuthContext,
    @Query('q') q?: string,
    @Query('warehouseId') warehouseId?: string,
  ) {
    return this.inv.listSerials(
      auth,
      q?.trim() || undefined,
      warehouseId ? parseWith(z.string().uuid(), warehouseId) : undefined,
    );
  }

  @Post('stock/adjust')
  @RequirePermission('inventory.stock.adjust')
  @ApiOperation({ summary: 'Adjust stock up or down with a required reason (blocks negative stock)' })
  adjustStock(@CurrentAuth() auth: AuthContext, @Body() body: unknown) {
    return this.inv.adjustStock(auth, parseWith(stockAdjustSchema, body));
  }

  @Post('stock/transfer')
  @RequirePermission('inventory.stock.transfer')
  @ApiOperation({ summary: 'Transfer stock or serialized units between stores/vans' })
  transferStock(@CurrentAuth() auth: AuthContext, @Body() body: unknown) {
    return this.inv.transferStock(auth, parseWith(stockTransferSchema, body));
  }

  @Get('subscribers/:subscriberId/equipment')
  @RequirePermission('inventory.stock.read')
  listSubscriberEquipment(
    @CurrentAuth() auth: AuthContext,
    @Param('subscriberId', new ParseUUIDPipe()) subscriberId: string,
  ) {
    return this.inv.listSubscriberEquipment(auth, subscriberId);
  }

  @Post('equipment/assign')
  @RequirePermission('inventory.stock.adjust')
  assignEquipment(@CurrentAuth() auth: AuthContext, @Body() body: unknown) {
    return this.inv.assignEquipment(auth, parseWith(assignEquipmentSchema, body));
  }

  @Post('equipment/:id/resolve')
  @HttpCode(200)
  @RequirePermission('inventory.stock.adjust')
  resolveEquipmentReturn(
    @CurrentAuth() auth: AuthContext,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: unknown,
  ) {
    return this.inv.resolveEquipmentReturn(auth, id, parseWith(returnEquipmentSchema, body));
  }

  @Get('purchases')
  @RequirePermission('inventory.purchase.read')
  listPurchaseOrders(@CurrentAuth() auth: AuthContext, @Query('branchId') branchId?: string) {
    return this.inv.listPurchaseOrders(
      auth,
      branchId ? parseWith(z.string().uuid(), branchId) : undefined,
    );
  }

  @Post('purchases')
  @RequirePermission('inventory.purchase.read')
  createPurchaseOrder(@CurrentAuth() auth: AuthContext, @Body() body: unknown) {
    return this.inv.createPurchaseOrder(auth, parseWith(createPurchaseOrderSchema, body));
  }

  @Post('purchases/:id/approve')
  @HttpCode(200)
  @RequirePermission('inventory.purchase.approve')
  approvePurchaseOrder(@CurrentAuth() auth: AuthContext, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.inv.approvePurchaseOrder(auth, id);
  }

  @Post('purchases/:id/receive')
  @HttpCode(200)
  @RequirePermission('inventory.stock.adjust')
  receivePurchaseOrder(
    @CurrentAuth() auth: AuthContext,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: unknown,
  ) {
    return this.inv.receivePurchaseOrder(auth, id, parseWith(receivePurchaseOrderSchema, body));
  }
}

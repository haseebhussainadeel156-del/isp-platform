'use client';

import * as React from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Badge, Button, Card, ErrorState, Input, Modal, Select, Table, Tabs, useToast } from '@isp/ui';
import { AppShell } from '@/components/AppShell';
import { api } from '@/lib/api';
import { formatMinor, parseMoneyToMinor } from '@/lib/money';
import { useTenantCurrency } from '@/lib/useTenantCurrency';

interface BranchRef {
  id: string;
  name: string;
  code: string;
}

interface WarehouseRow {
  id: string;
  branchId: string;
  name: string;
  code: string;
  type: string;
  isActive: boolean;
  branch: { id: string; name: string; code: string };
}

interface ItemRow {
  id: string;
  sku: string;
  name: string;
  unit: string;
  itemType: string;
  trackingMode: string;
  reorderThreshold: number;
  costMinor: string;
  salePriceMinor: string;
  currency: string;
  isActive: boolean;
}

interface StockRow {
  id: string;
  warehouseId: string;
  itemId: string;
  onHand: number;
  reserved: number;
  available: number;
  lowStock: boolean;
  warehouse: { id: string; name: string; code: string; type: string; branchId: string };
  item: ItemRow;
}

interface MovementRow {
  id: string;
  type: string;
  quantity: number;
  reason: string | null;
  createdAt: string;
  item: { sku: string; name: string; unit: string };
  serialAsset: { serialNumber: string } | null;
  fromWarehouse: { code: string; name: string } | null;
  toWarehouse: { code: string; name: string } | null;
}

interface SerialRow {
  id: string;
  serialNumber: string;
  macAddress: string | null;
  status: string;
  condition: string;
  item: { sku: string; name: string; itemType: string };
  warehouse: { name: string; code: string } | null;
}

interface SupplierRow {
  id: string;
  name: string;
  code: string;
  phone: string | null;
  email: string | null;
}

interface PurchaseOrderRow {
  id: string;
  poNumber: string;
  status: string;
  totalMinor: string;
  currency: string;
  createdAt: string;
  supplier: { name: string; code: string };
  warehouse: { name: string; code: string };
  branch: { name: string; code: string };
  lines: Array<{
    id: string;
    qtyOrdered: number;
    qtyReceived: number;
    unitCostMinor: string;
    item: { id: string; sku: string; name: string; trackingMode: string };
  }>;
}

function movementLabel(type: string) {
  return type.replace(/_/g, ' ').toLowerCase().replace(/^\w/, (c) => c.toUpperCase());
}

function InventoryContent({ permissions }: { permissions: string[] }) {
  const qc = useQueryClient();
  const toast = useToast();
  const { currency } = useTenantCurrency();

  const canManageItems = permissions.includes('inventory.item.manage');
  const canAdjust = permissions.includes('inventory.stock.adjust');
  const canTransfer = permissions.includes('inventory.stock.transfer');
  const canReadPurchases = permissions.includes('inventory.purchase.read');
  const canApprovePo = permissions.includes('inventory.purchase.approve');
  const canReadBranches = permissions.includes('organization.branch.read');

  const [tab, setTab] = React.useState('stock');
  const [branchFilter, setBranchFilter] = React.useState('');
  const [serialSearch, setSerialSearch] = React.useState('');

  // Modals
  const [itemOpen, setItemOpen] = React.useState(false);
  const [itemSku, setItemSku] = React.useState('');
  const [itemName, setItemName] = React.useState('');
  const [itemType, setItemType] = React.useState('ONU');
  const [trackingMode, setTrackingMode] = React.useState('SERIAL');
  const [itemUnit, setItemUnit] = React.useState('pcs');
  const [reorder, setReorder] = React.useState('5');
  const [costInput, setCostInput] = React.useState('0');
  const [saleInput, setSaleInput] = React.useState('0');

  const [whOpen, setWhOpen] = React.useState(false);
  const [whName, setWhName] = React.useState('');
  const [whCode, setWhCode] = React.useState('');
  const [whType, setWhType] = React.useState('BRANCH_STORE');
  const [whBranchId, setWhBranchId] = React.useState('');

  const [adjOpen, setAdjOpen] = React.useState(false);
  const [adjWhId, setAdjWhId] = React.useState('');
  const [adjItemId, setAdjItemId] = React.useState('');
  const [adjDelta, setAdjDelta] = React.useState('1');
  const [adjReason, setAdjReason] = React.useState('');
  const [adjSerials, setAdjSerials] = React.useState('');

  const [trOpen, setTrOpen] = React.useState(false);
  const [trFrom, setTrFrom] = React.useState('');
  const [trTo, setTrTo] = React.useState('');
  const [trItem, setTrItem] = React.useState('');
  const [trQty, setTrQty] = React.useState('1');
  const [trReason, setTrReason] = React.useState('');

  const [supOpen, setSupOpen] = React.useState(false);
  const [supName, setSupName] = React.useState('');
  const [supCode, setSupCode] = React.useState('');
  const [supPhone, setSupPhone] = React.useState('');

  const [poOpen, setPoOpen] = React.useState(false);
  const [poSupplierId, setPoSupplierId] = React.useState('');
  const [poWarehouseId, setPoWarehouseId] = React.useState('');
  const [poItemId, setPoItemId] = React.useState('');
  const [poQty, setPoQty] = React.useState('10');
  const [poCost, setPoCost] = React.useState('0');

  const branchesQuery = useQuery({
    queryKey: ['branches', 'for-inv'],
    enabled: canReadBranches,
    queryFn: async () => (await api.get<{ data: BranchRef[] }>('/branches?limit=100')).data,
  });
  const warehousesQuery = useQuery({
    queryKey: ['inventory', 'warehouses', branchFilter],
    queryFn: async () =>
      (await api.get<{ data: WarehouseRow[] }>(branchFilter ? `/inventory/warehouses?branchId=${branchFilter}` : '/inventory/warehouses')).data,
  });
  const itemsQuery = useQuery({
    queryKey: ['inventory', 'items'],
    queryFn: async () => (await api.get<{ data: ItemRow[] }>('/inventory/items')).data,
  });
  const stockQuery = useQuery({
    queryKey: ['inventory', 'stock', branchFilter],
    queryFn: async () =>
      (await api.get<{ data: StockRow[] }>(branchFilter ? `/inventory/stock?branchId=${branchFilter}` : '/inventory/stock')).data,
  });
  const movementsQuery = useQuery({
    queryKey: ['inventory', 'movements', branchFilter],
    enabled: tab === 'movements',
    queryFn: async () =>
      (await api.get<{ data: MovementRow[] }>(branchFilter ? `/inventory/movements?branchId=${branchFilter}` : '/inventory/movements')).data,
  });
  const serialsQuery = useQuery({
    queryKey: ['inventory', 'serials', serialSearch],
    enabled: tab === 'serials',
    queryFn: async () =>
      (await api.get<{ data: SerialRow[] }>(serialSearch.trim() ? `/inventory/serials?q=${encodeURIComponent(serialSearch.trim())}` : '/inventory/serials')).data,
  });
  const suppliersQuery = useQuery({
    queryKey: ['inventory', 'suppliers'],
    enabled: canReadPurchases && tab === 'purchases',
    queryFn: async () => (await api.get<{ data: SupplierRow[] }>('/inventory/suppliers')).data,
  });
  const posQuery = useQuery({
    queryKey: ['inventory', 'purchases', branchFilter],
    enabled: canReadPurchases && tab === 'purchases',
    queryFn: async () =>
      (await api.get<{ data: PurchaseOrderRow[] }>(branchFilter ? `/inventory/purchases?branchId=${branchFilter}` : '/inventory/purchases')).data,
  });

  const branches = branchesQuery.data ?? [];
  const warehouses = warehousesQuery.data ?? [];
  const items = itemsQuery.data ?? [];
  const stock = stockQuery.data ?? [];
  const lowStockCount = stock.filter((s) => s.lowStock).length;

  async function refreshAll() {
    await qc.invalidateQueries({ queryKey: ['inventory'] });
  }

  async function handleCreateItem(e: React.FormEvent) {
    e.preventDefault();
    const costMinor = parseMoneyToMinor(costInput || '0');
    const saleMinor = parseMoneyToMinor(saleInput || '0');
    if (costMinor === null || saleMinor === null) {
      toast.push('Enter valid cost and sale prices.', 'error');
      return;
    }
    try {
      await api.post('/inventory/items', {
        sku: itemSku.trim(),
        name: itemName.trim(),
        itemType,
        trackingMode,
        unit: itemUnit.trim() || 'pcs',
        reorderThreshold: Number(reorder) || 0,
        costMinor: costMinor.toString(),
        salePriceMinor: saleMinor.toString(),
        currency,
      });
      setItemOpen(false);
      setItemSku('');
      setItemName('');
      await refreshAll();
      toast.push('Item added.', 'success');
    } catch (err) {
      toast.push(err instanceof Error ? err.message : 'Could not add item.', 'error');
    }
  }

  async function handleCreateWarehouse(e: React.FormEvent) {
    e.preventDefault();
    try {
      await api.post('/inventory/warehouses', {
        name: whName.trim(),
        code: whCode.trim(),
        type: whType,
        ...(whBranchId ? { branchId: whBranchId } : {}),
      });
      setWhOpen(false);
      setWhName('');
      setWhCode('');
      await refreshAll();
      toast.push('Store / van added.', 'success');
    } catch (err) {
      toast.push(err instanceof Error ? err.message : 'Could not add store.', 'error');
    }
  }

  async function handleAdjustStock(e: React.FormEvent) {
    e.preventDefault();
    try {
      const serials = adjSerials
        .split(/[\n,]+/)
        .map((s) => s.trim())
        .filter(Boolean);
      await api.post('/inventory/stock/adjust', {
        warehouseId: adjWhId,
        itemId: adjItemId,
        delta: Number(adjDelta),
        reason: adjReason.trim(),
        ...(serials.length > 0 ? { serialNumbers: serials } : {}),
      });
      setAdjOpen(false);
      setAdjReason('');
      setAdjSerials('');
      await refreshAll();
      toast.push('Stock updated.', 'success');
    } catch (err) {
      toast.push(err instanceof Error ? err.message : 'Could not adjust stock.', 'error');
    }
  }

  async function handleTransferStock(e: React.FormEvent) {
    e.preventDefault();
    try {
      await api.post('/inventory/stock/transfer', {
        fromWarehouseId: trFrom,
        toWarehouseId: trTo,
        itemId: trItem,
        quantity: Number(trQty),
        reason: trReason.trim() || undefined,
      });
      setTrOpen(false);
      setTrReason('');
      await refreshAll();
      toast.push('Stock transferred.', 'success');
    } catch (err) {
      toast.push(err instanceof Error ? err.message : 'Could not transfer stock.', 'error');
    }
  }

  async function handleCreateSupplier(e: React.FormEvent) {
    e.preventDefault();
    try {
      await api.post('/inventory/suppliers', {
        name: supName.trim(),
        code: supCode.trim(),
        phone: supPhone.trim() || null,
      });
      setSupOpen(false);
      setSupName('');
      setSupCode('');
      setSupPhone('');
      await refreshAll();
      toast.push('Supplier added.', 'success');
    } catch (err) {
      toast.push(err instanceof Error ? err.message : 'Could not add supplier.', 'error');
    }
  }

  async function handleCreatePo(e: React.FormEvent) {
    e.preventDefault();
    const unitCost = parseMoneyToMinor(poCost || '0');
    if (unitCost === null) {
      toast.push('Enter a valid unit cost.', 'error');
      return;
    }
    try {
      await api.post('/inventory/purchases', {
        supplierId: poSupplierId,
        warehouseId: poWarehouseId,
        currency,
        lines: [{ itemId: poItemId, qtyOrdered: Number(poQty) || 1, unitCostMinor: unitCost.toString() }],
      });
      setPoOpen(false);
      await refreshAll();
      toast.push('Purchase order created.', 'success');
    } catch (err) {
      toast.push(err instanceof Error ? err.message : 'Could not create purchase order.', 'error');
    }
  }

  async function handleApprovePo(poId: string) {
    try {
      await api.post(`/inventory/purchases/${poId}/approve`, {});
      await refreshAll();
      toast.push('Purchase order approved.', 'success');
    } catch (err) {
      toast.push(err instanceof Error ? err.message : 'Could not approve order.', 'error');
    }
  }

  async function handleQuickReceivePo(po: PurchaseOrderRow) {
    const remaining = po.lines.filter((l) => l.qtyReceived < l.qtyOrdered);
    if (remaining.length === 0) return;
    const hasSerial = remaining.some((l) => l.item.trackingMode === 'SERIAL');
    let serialMap: Record<string, string[]> = {};
    if (hasSerial) {
      for (const l of remaining) {
        if (l.item.trackingMode === 'SERIAL') {
          const need = l.qtyOrdered - l.qtyReceived;
          const raw = window.prompt(`Enter ${need} serial number(s) separated by commas for ${l.item.name}:`);
          if (!raw) return;
          serialMap[l.id] = raw.split(',').map((s) => s.trim()).filter(Boolean);
        }
      }
    }
    try {
      await api.post(`/inventory/purchases/${po.id}/receive`, {
        lines: remaining.map((l) => ({
          lineId: l.id,
          qtyToReceive: l.qtyOrdered - l.qtyReceived,
          ...(serialMap[l.id] ? { serialNumbers: serialMap[l.id] } : {}),
        })),
      });
      await refreshAll();
      toast.push(`Received stock for ${po.poNumber}.`, 'success');
    } catch (err) {
      toast.push(err instanceof Error ? err.message : 'Could not receive order.', 'error');
    }
  }

  const tabs = [
    { id: 'stock', label: `Stock (${stock.length})` },
    { id: 'items', label: `Items (${items.length})` },
    { id: 'warehouses', label: `Stores & Vans (${warehouses.length})` },
    { id: 'movements', label: 'History' },
    { id: 'serials', label: 'Serial Numbers' },
    ...(canReadPurchases ? [{ id: 'purchases', label: 'Suppliers & Orders' }] : []),
  ];

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, marginBottom: 18, flexWrap: 'wrap' }}>
        <div>
          <h1 style={{ margin: 0 }}>Inventory</h1>
          <p style={{ margin: '4px 0 0', fontSize: 13.5, color: 'var(--isp-muted)' }}>
            Track routers, ONUs, cables, branch stores, technician vans, and supplier orders.
          </p>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {canAdjust ? (
            <Button type="button" variant="secondary" onClick={() => setAdjOpen(true)}>
              Adjust Stock
            </Button>
          ) : null}
          {canTransfer ? (
            <Button type="button" variant="secondary" onClick={() => setTrOpen(true)}>
              Transfer Stock
            </Button>
          ) : null}
          {canManageItems ? (
            <Button type="button" onClick={() => setItemOpen(true)}>
              + Add Item
            </Button>
          ) : null}
        </div>
      </div>

      <div className="isp-grid" style={{ marginBottom: 18 }}>
        <Card>
          <div className="isp-detail-label">Total items</div>
          <div className="isp-kpi-value">{items.length}</div>
        </Card>
        <Card>
          <div className="isp-detail-label">Stores &amp; vans</div>
          <div className="isp-kpi-value">{warehouses.length}</div>
        </Card>
        <Card>
          <div className="isp-detail-label">Low stock alerts</div>
          <div className="isp-kpi-value" style={{ color: lowStockCount > 0 ? 'var(--isp-danger)' : 'var(--isp-success)' }}>
            {lowStockCount}
          </div>
        </Card>
        {canReadBranches && branches.length > 1 ? (
          <Card>
            <Select
              label="Filter by branch"
              value={branchFilter}
              onChange={(e) => setBranchFilter(e.target.value)}
              options={[
                { value: '', label: 'All branches' },
                ...branches.map((b) => ({ value: b.id, label: `${b.name} (${b.code})` })),
              ]}
            />
          </Card>
        ) : null}
      </div>

      <Tabs activeId={tab} onChange={setTab} items={tabs} />

      {tab === 'stock' ? (
        <div style={{ marginTop: 14 }}>
          {stockQuery.isError ? (
            <ErrorState message="Could not load stock levels." onRetry={() => void stockQuery.refetch()} />
          ) : (
            <Table
              loading={stockQuery.isLoading}
              rows={stock}
              emptyText="No stock recorded yet. Add an item, create a store, and adjust or receive stock."
              columns={[
                { key: 'item', header: 'Item', render: (r) => <strong>{r.item.name}</strong> },
                { key: 'sku', header: 'SKU', render: (r) => <Badge tone="neutral">{r.item.sku}</Badge> },
                { key: 'store', header: 'Store / Van', render: (r) => `${r.warehouse.name} (${r.warehouse.code})` },
                { key: 'onHand', header: 'On hand', render: (r) => `${r.onHand} ${r.item.unit}` },
                { key: 'available', header: 'Available', render: (r) => `${r.available} ${r.item.unit}` },
                {
                  key: 'status',
                  header: 'Alert',
                  render: (r) =>
                    r.lowStock ? <Badge tone="danger">Low stock</Badge> : <Badge tone="success">OK</Badge>,
                },
              ]}
            />
          )}
        </div>
      ) : null}

      {tab === 'items' ? (
        <div style={{ marginTop: 14 }}>
          <Table
            loading={itemsQuery.isLoading}
            rows={items}
            emptyText="No items defined yet."
            columns={[
              { key: 'name', header: 'Name', render: (r) => <strong>{r.name}</strong> },
              { key: 'sku', header: 'SKU', render: (r) => <Badge tone="neutral">{r.sku}</Badge> },
              { key: 'type', header: 'Type', render: (r) => r.itemType },
              { key: 'track', header: 'Tracking', render: (r) => (r.trackingMode === 'SERIAL' ? 'By serial' : `By quantity (${r.unit})`) },
              { key: 'cost', header: 'Cost', render: (r) => formatMinor(r.costMinor, r.currency) },
              { key: 'sale', header: 'Sale price', render: (r) => formatMinor(r.salePriceMinor, r.currency) },
              { key: 'reorder', header: 'Low alert at', render: (r) => r.reorderThreshold },
            ]}
          />
        </div>
      ) : null}

      {tab === 'warehouses' ? (
        <div style={{ marginTop: 14 }}>
          {canManageItems ? (
            <div style={{ marginBottom: 10 }}>
              <Button type="button" size="sm" onClick={() => setWhOpen(true)}>
                + Add Store / Van
              </Button>
            </div>
          ) : null}
          <Table
            loading={warehousesQuery.isLoading}
            rows={warehouses}
            emptyText="No stores or vans added yet."
            columns={[
              { key: 'name', header: 'Name', render: (r) => <strong>{r.name}</strong> },
              { key: 'code', header: 'Code', render: (r) => <Badge tone="neutral">{r.code}</Badge> },
              { key: 'type', header: 'Type', render: (r) => movementLabel(r.type) },
              { key: 'branch', header: 'Branch', render: (r) => `${r.branch.name} (${r.branch.code})` },
            ]}
          />
        </div>
      ) : null}

      {tab === 'movements' ? (
        <div style={{ marginTop: 14 }}>
          <Table
            loading={movementsQuery.isLoading}
            rows={movementsQuery.data ?? []}
            emptyText="No stock movements yet."
            columns={[
              { key: 'when', header: 'When', render: (r) => new Date(r.createdAt).toLocaleString() },
              { key: 'type', header: 'Movement', render: (r) => <Badge tone="info">{movementLabel(r.type)}</Badge> },
              { key: 'item', header: 'Item', render: (r) => `${r.item.name} (${r.item.sku})` },
              { key: 'qty', header: 'Qty', render: (r) => `${r.quantity} ${r.item.unit}` },
              { key: 'serial', header: 'Serial', render: (r) => r.serialAsset?.serialNumber ?? '—' },
              {
                key: 'route',
                header: 'From → To',
                render: (r) => `${r.fromWarehouse?.code ?? '—'} → ${r.toWarehouse?.code ?? '—'}`,
              },
              { key: 'reason', header: 'Reason', render: (r) => r.reason ?? '—' },
            ]}
          />
        </div>
      ) : null}

      {tab === 'serials' ? (
        <div style={{ marginTop: 14 }}>
          <Card>
            <Input
              label="Search serial number or MAC"
              placeholder="e.g. ZTEG..."
              value={serialSearch}
              onChange={(e) => setSerialSearch(e.target.value)}
            />
          </Card>
          <div style={{ marginTop: 12 }}>
            <Table
              loading={serialsQuery.isLoading}
              rows={serialsQuery.data ?? []}
              emptyText="No tracked serial numbers found."
              columns={[
                { key: 'serial', header: 'Serial', render: (r) => <strong>{r.serialNumber}</strong> },
                { key: 'item', header: 'Item', render: (r) => r.item.name },
                { key: 'store', header: 'Store', render: (r) => r.warehouse ? `${r.warehouse.name} (${r.warehouse.code})` : 'Out with customer' },
                { key: 'status', header: 'Status', render: (r) => <Badge tone={r.status === 'IN_STOCK' ? 'success' : 'neutral'}>{movementLabel(r.status)}</Badge> },
                { key: 'cond', header: 'Condition', render: (r) => movementLabel(r.condition) },
              ]}
            />
          </div>
        </div>
      ) : null}

      {tab === 'purchases' && canReadPurchases ? (
        <div style={{ marginTop: 14, display: 'grid', gap: 16 }}>
          <div style={{ display: 'flex', gap: 8 }}>
            {canManageItems ? (
              <Button type="button" size="sm" variant="secondary" onClick={() => setSupOpen(true)}>
                + Add Supplier
              </Button>
            ) : null}
            <Button type="button" size="sm" onClick={() => setPoOpen(true)}>
              + New Purchase Order
            </Button>
          </div>
          <Table
            loading={posQuery.isLoading}
            rows={posQuery.data ?? []}
            emptyText="No purchase orders yet."
            columns={[
              { key: 'poNumber', header: 'PO #', render: (r) => <strong>{r.poNumber}</strong> },
              { key: 'supplier', header: 'Supplier', render: (r) => r.supplier.name },
              { key: 'store', header: 'Store', render: (r) => r.warehouse.name },
              { key: 'total', header: 'Total', render: (r) => formatMinor(r.totalMinor, r.currency) },
              {
                key: 'status',
                header: 'Status',
                render: (r) => (
                  <Badge tone={r.status === 'RECEIVED' ? 'success' : r.status === 'APPROVED' ? 'info' : 'neutral'}>
                    {movementLabel(r.status)}
                  </Badge>
                ),
              },
              {
                key: 'actions',
                header: 'Actions',
                render: (r) => (
                  <div style={{ display: 'flex', gap: 6 }}>
                    {r.status === 'DRAFT' && canApprovePo ? (
                      <Button type="button" size="sm" onClick={() => void handleApprovePo(r.id)}>
                        Approve
                      </Button>
                    ) : null}
                    {(r.status === 'APPROVED' || r.status === 'PARTIALLY_RECEIVED') && canAdjust ? (
                      <Button type="button" size="sm" variant="secondary" onClick={() => void handleQuickReceivePo(r)}>
                        Receive Stock
                      </Button>
                    ) : null}
                  </div>
                ),
              },
            ]}
          />
          <Table
            loading={suppliersQuery.isLoading}
            rows={suppliersQuery.data ?? []}
            emptyText="No suppliers added yet."
            columns={[
              { key: 'name', header: 'Supplier', render: (r) => <strong>{r.name}</strong> },
              { key: 'code', header: 'Code', render: (r) => <Badge tone="neutral">{r.code}</Badge> },
              { key: 'phone', header: 'Phone', render: (r) => r.phone ?? '—' },
              { key: 'email', header: 'Email', render: (r) => r.email ?? '—' },
            ]}
          />
        </div>
      ) : null}

      {/* Add Item Modal */}
      <Modal open={itemOpen} title="Add Inventory Item" onClose={() => setItemOpen(false)}>
        <form onSubmit={(e) => void handleCreateItem(e)}>
          <Input label="Item name *" required placeholder="e.g. Huawei HG8245H ONU" value={itemName} onChange={(e) => setItemName(e.target.value)} />
          <Input label="SKU code *" required placeholder="ONU-HW-8245" value={itemSku} onChange={(e) => setItemSku(e.target.value)} />
          <Select label="Item type" value={itemType} onChange={(e) => setItemType(e.target.value)} options={[
            { value: 'ONU', label: 'ONU / Fiber Box' },
            { value: 'ROUTER', label: 'Router' },
            { value: 'STB', label: 'Set-Top Box' },
            { value: 'CABLE', label: 'Cable' },
            { value: 'ACCESSORY', label: 'Accessory' },
            { value: 'OTHER', label: 'Other' },
          ]} />
          <Select label="Tracking method" value={trackingMode} onChange={(e) => setTrackingMode(e.target.value)} options={[
            { value: 'SERIAL', label: 'By serial number (one by one)' },
            { value: 'QUANTITY', label: 'By quantity (bulk count)' },
          ]} />
          <Input label="Unit" value={itemUnit} onChange={(e) => setItemUnit(e.target.value)} />
          <Input label="Low stock alert at" type="number" min="0" value={reorder} onChange={(e) => setReorder(e.target.value)} />
          <Input label={`Unit cost (${currency})`} value={costInput} onChange={(e) => setCostInput(e.target.value)} />
          <Input label={`Sale price (${currency})`} value={saleInput} onChange={(e) => setSaleInput(e.target.value)} />
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <Button type="button" variant="secondary" onClick={() => setItemOpen(false)}>Cancel</Button>
            <Button type="submit">Add Item</Button>
          </div>
        </form>
      </Modal>

      {/* Add Store / Van Modal */}
      <Modal open={whOpen} title="Add Store or Technician Van" onClose={() => setWhOpen(false)}>
        <form onSubmit={(e) => void handleCreateWarehouse(e)}>
          <Input label="Name *" required placeholder="e.g. Main Store" value={whName} onChange={(e) => setWhName(e.target.value)} />
          <Input label="Short code *" required placeholder="MAIN-STR" value={whCode} onChange={(e) => setWhCode(e.target.value)} />
          <Select label="Type" value={whType} onChange={(e) => setWhType(e.target.value)} options={[
            { value: 'MAIN', label: 'Main Warehouse' },
            { value: 'BRANCH_STORE', label: 'Branch Store' },
            { value: 'TECHNICIAN_VAN', label: 'Technician Van' },
          ]} />
          {branches.length > 0 ? (
            <Select label="Branch" value={whBranchId} onChange={(e) => setWhBranchId(e.target.value)} options={[
              { value: '', label: '(Default / HQ)' },
              ...branches.map((b) => ({ value: b.id, label: `${b.name} (${b.code})` })),
            ]} />
          ) : null}
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <Button type="button" variant="secondary" onClick={() => setWhOpen(false)}>Cancel</Button>
            <Button type="submit">Save</Button>
          </div>
        </form>
      </Modal>

      {/* Adjust Stock Modal */}
      <Modal open={adjOpen} title="Adjust Stock" onClose={() => setAdjOpen(false)}>
        <form onSubmit={(e) => void handleAdjustStock(e)}>
          <Select label="Store / Van *" required value={adjWhId} onChange={(e) => setAdjWhId(e.target.value)} options={[
            { value: '', label: 'Select store…' },
            ...warehouses.map((w) => ({ value: w.id, label: `${w.name} (${w.code})` })),
          ]} />
          <Select label="Item *" required value={adjItemId} onChange={(e) => setAdjItemId(e.target.value)} options={[
            { value: '', label: 'Select item…' },
            ...items.map((i) => ({ value: i.id, label: `${i.name} (${i.sku})` })),
          ]} />
          <Input label="Change (+ to add, - to remove) *" type="number" required value={adjDelta} onChange={(e) => setAdjDelta(e.target.value)} />
          <Input label="Serial numbers (comma separated, if adding serial-tracked item)" value={adjSerials} onChange={(e) => setAdjSerials(e.target.value)} />
          <Input label="Reason *" required placeholder="e.g. Opening stock count" value={adjReason} onChange={(e) => setAdjReason(e.target.value)} />
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <Button type="button" variant="secondary" onClick={() => setAdjOpen(false)}>Cancel</Button>
            <Button type="submit">Save Adjustment</Button>
          </div>
        </form>
      </Modal>

      {/* Transfer Stock Modal */}
      <Modal open={trOpen} title="Transfer Stock Between Stores" onClose={() => setTrOpen(false)}>
        <form onSubmit={(e) => void handleTransferStock(e)}>
          <Select label="From store *" required value={trFrom} onChange={(e) => setTrFrom(e.target.value)} options={[
            { value: '', label: 'Select source store…' },
            ...warehouses.map((w) => ({ value: w.id, label: `${w.name} (${w.code})` })),
          ]} />
          <Select label="To store *" required value={trTo} onChange={(e) => setTrTo(e.target.value)} options={[
            { value: '', label: 'Select destination store…' },
            ...warehouses.map((w) => ({ value: w.id, label: `${w.name} (${w.code})` })),
          ]} />
          <Select label="Item *" required value={trItem} onChange={(e) => setTrItem(e.target.value)} options={[
            { value: '', label: 'Select item…' },
            ...items.filter((i) => i.trackingMode === 'QUANTITY').map((i) => ({ value: i.id, label: `${i.name} (${i.sku})` })),
          ]} />
          <Input label="Quantity *" type="number" min="1" required value={trQty} onChange={(e) => setTrQty(e.target.value)} />
          <Input label="Note (optional)" value={trReason} onChange={(e) => setTrReason(e.target.value)} />
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <Button type="button" variant="secondary" onClick={() => setTrOpen(false)}>Cancel</Button>
            <Button type="submit">Transfer</Button>
          </div>
        </form>
      </Modal>

      {/* Add Supplier Modal */}
      <Modal open={supOpen} title="Add Supplier" onClose={() => setSupOpen(false)}>
        <form onSubmit={(e) => void handleCreateSupplier(e)}>
          <Input label="Supplier name *" required value={supName} onChange={(e) => setSupName(e.target.value)} />
          <Input label="Code *" required placeholder="SUP-01" value={supCode} onChange={(e) => setSupCode(e.target.value)} />
          <Input label="Phone" value={supPhone} onChange={(e) => setSupPhone(e.target.value)} />
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <Button type="button" variant="secondary" onClick={() => setSupOpen(false)}>Cancel</Button>
            <Button type="submit">Save Supplier</Button>
          </div>
        </form>
      </Modal>

      {/* Create Purchase Order Modal */}
      <Modal open={poOpen} title="New Purchase Order" onClose={() => setPoOpen(false)}>
        <form onSubmit={(e) => void handleCreatePo(e)}>
          <Select label="Supplier *" required value={poSupplierId} onChange={(e) => setPoSupplierId(e.target.value)} options={[
            { value: '', label: 'Select supplier…' },
            ...(suppliersQuery.data ?? []).map((s) => ({ value: s.id, label: `${s.name} (${s.code})` })),
          ]} />
          <Select label="Deliver to store *" required value={poWarehouseId} onChange={(e) => setPoWarehouseId(e.target.value)} options={[
            { value: '', label: 'Select store…' },
            ...warehouses.map((w) => ({ value: w.id, label: `${w.name} (${w.code})` })),
          ]} />
          <Select label="Item *" required value={poItemId} onChange={(e) => setPoItemId(e.target.value)} options={[
            { value: '', label: 'Select item…' },
            ...items.map((i) => ({ value: i.id, label: `${i.name} (${i.sku})` })),
          ]} />
          <Input label="Quantity *" type="number" min="1" required value={poQty} onChange={(e) => setPoQty(e.target.value)} />
          <Input label={`Unit cost (${currency}) *`} required value={poCost} onChange={(e) => setPoCost(e.target.value)} />
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <Button type="button" variant="secondary" onClick={() => setPoOpen(false)}>Cancel</Button>
            <Button type="submit">Create Order</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

export default function InventoryPage() {
  return (
    <AppShell>
      {(me) => <InventoryContent permissions={me.permissions} />}
    </AppShell>
  );
}

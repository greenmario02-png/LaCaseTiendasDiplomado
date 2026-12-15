import { prisma } from '../config/database';

export interface OrderForRevenue {
  createdAt: Date;
  total: number;
  status: string;
  paymentStatus: string;
}

export interface OrderItemForRanking {
  productId: number;
  name: string;
  quantity: number;
  unitPrice: number;
}

export interface CompletedReturnForReport {
  updatedAt: Date;
  refundAmount: number | null;
  productId: number;
  quantity: number;
  unitPrice: number;
  orderCreatedAt: Date;
}

export function getCompletedReturnAmount(returned: Pick<CompletedReturnForReport, 'refundAmount' | 'quantity' | 'unitPrice'>) {
  return returned.refundAmount ?? returned.quantity * returned.unitPrice;
}

export interface ProductForStock {
  id: number;
  name: string;
  stock: number;
}

const LOW_STOCK_THRESHOLD = 5;

/** Ingresos verificados (no cancelados, pago VERIFIED) agrupados por día dentro de [start, end]. */
export function groupRevenueByDay(orders: OrderForRevenue[], start: Date, end: Date, returns: CompletedReturnForReport[] = []) {
  const byDay = new Map<string, { revenue: number; orders: number }>();
  for (const o of orders) {
    if (o.status === 'CANCELLED' || o.paymentStatus !== 'VERIFIED') continue;
    const key = o.createdAt.toISOString().slice(0, 10);
    const cur = byDay.get(key) ?? { revenue: 0, orders: 0 };
    cur.revenue += o.total;
    cur.orders += 1;
    byDay.set(key, cur);
  }
  for (const returned of returns) {
    const key = returned.updatedAt.toISOString().slice(0, 10);
    const cur = byDay.get(key) ?? { revenue: 0, orders: 0 };
    cur.revenue -= getCompletedReturnAmount(returned);
    byDay.set(key, cur);
  }
  const days: { date: string; revenue: number; orders: number }[] = [];
  const cursor = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), start.getUTCDate()));
  const last = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth(), end.getUTCDate()));
  while (cursor <= last) {
    const key = cursor.toISOString().slice(0, 10);
    const d = byDay.get(key);
    days.push({ date: key, revenue: d?.revenue ?? 0, orders: d?.orders ?? 0 });
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return days;
}

/** Total de ingresos verificados (no cancelados, pago VERIFIED) del rango. */
export function computeTotalRevenue(orders: OrderForRevenue[], returns: CompletedReturnForReport[] = []): number {
  const gross = orders.reduce((sum, o) => (o.status !== 'CANCELLED' && o.paymentStatus === 'VERIFIED' ? sum + o.total : sum), 0);
  return gross - returns.reduce((sum, returned) => sum + getCompletedReturnAmount(returned), 0);
}

/** Cantidad de pedidos del rango agrupados por estado (incluye cancelados: es un conteo, no ingresos). */
export function countOrdersByStatus(orders: { status: string }[]) {
  const counts = new Map<string, number>();
  for (const o of orders) counts.set(o.status, (counts.get(o.status) ?? 0) + 1);
  return Array.from(counts.entries()).map(([status, count]) => ({ status, count }));
}

/** Productos más vendidos por unidades, con sus ingresos, ordenados de mayor a menor. */
export function rankTopProducts(items: OrderItemForRanking[], limit = 10, returns: CompletedReturnForReport[] = []) {
  const byProduct = new Map<number, { productId: number; name: string; quantitySold: number; revenue: number }>();
  for (const it of items) {
    const cur = byProduct.get(it.productId) ?? { productId: it.productId, name: it.name, quantitySold: 0, revenue: 0 };
    cur.quantitySold += it.quantity;
    cur.revenue += it.quantity * it.unitPrice;
    byProduct.set(it.productId, cur);
  }
  for (const returned of returns) {
    const cur = byProduct.get(returned.productId);
    if (!cur) continue;
    const returnedQuantity = Math.min(cur.quantitySold, returned.quantity);
    const returnedRevenue = Math.min(cur.revenue, getCompletedReturnAmount(returned));
    cur.quantitySold -= returnedQuantity;
    cur.revenue -= returnedRevenue;
  }
  return Array.from(byProduct.values())
    .filter((product) => product.quantitySold > 0)
    .sort((a, b) => b.quantitySold - a.quantitySold)
    .slice(0, limit);
}

/** Marca con bajo stock los productos por debajo del umbral, sin reordenarlos. */
export function flagLowStock(products: ProductForStock[], threshold = LOW_STOCK_THRESHOLD) {
  return products.map((p) => ({ ...p, lowStock: p.stock < threshold }));
}

export interface SellerReportsResult {
  range: { startDate: string; endDate: string };
  revenueByDay: { date: string; revenue: number; orders: number }[];
  totalRevenue: number;
  totalRefunds: number;
  ordersByStatus: { status: string; count: number }[];
  topProducts: { productId: number; name: string; quantitySold: number; revenue: number }[];
  stock: { id: number; name: string; stock: number; lowStock: boolean }[];
}

/** Reúne los datos del reporte del vendedor para el rango [startDate, endDate] (ambos inclusive). */
export async function getSellerReportsData(sellerId: number, startDate: Date, endDate: Date): Promise<SellerReportsResult> {
  const rangeEnd = new Date(endDate.getTime() + 24 * 60 * 60 * 1000 - 1); // fin de día inclusivo

  const [orders, orderItemsRaw, products, completedReturnsRaw] = await Promise.all([
    prisma.order.findMany({
      where: { sellerId, createdAt: { gte: startDate, lte: rangeEnd } },
      select: { createdAt: true, total: true, status: true, paymentStatus: true },
    }),
    prisma.orderItem.findMany({
      where: {
        isGift: false,
        order: { sellerId, createdAt: { gte: startDate, lte: rangeEnd }, status: { not: 'CANCELLED' }, paymentStatus: 'VERIFIED' },
      },
      select: { productId: true, quantity: true, unitPrice: true, product: { select: { name: true } } },
    }),
    prisma.product.findMany({
      where: { sellerId, isActive: true },
      select: { id: true, name: true, stock: true },
      orderBy: { stock: 'asc' },
    }),
    prisma.returnRequest.findMany({
      where: {
        sellerId,
        status: 'COMPLETED',
        order: { status: { not: 'CANCELLED' }, paymentStatus: 'VERIFIED' },
      },
      select: {
        updatedAt: true,
        refundAmount: true,
        orderItem: {
          select: { productId: true, quantity: true, unitPrice: true, order: { select: { createdAt: true } } },
        },
      },
    }),
  ]);

  const completedReturns: CompletedReturnForReport[] = completedReturnsRaw.map((returned) => ({
    updatedAt: returned.updatedAt,
    refundAmount: returned.refundAmount === null ? null : Number(returned.refundAmount),
    productId: returned.orderItem.productId,
    quantity: returned.orderItem.quantity,
    unitPrice: Number(returned.orderItem.unitPrice),
    orderCreatedAt: returned.orderItem.order.createdAt,
  }));
  const returnsInRange = completedReturns.filter((returned) => returned.updatedAt >= startDate && returned.updatedAt <= rangeEnd);
  const returnsForSalesInRange = completedReturns.filter(
    (returned) => returned.orderCreatedAt >= startDate && returned.orderCreatedAt <= rangeEnd,
  );

  const ordersForRevenue: OrderForRevenue[] = orders.map((o) => ({
    createdAt: o.createdAt,
    total: Number(o.total),
    status: o.status,
    paymentStatus: o.paymentStatus,
  }));
  const itemsForRanking: OrderItemForRanking[] = orderItemsRaw.map((it) => ({
    productId: it.productId,
    name: it.product.name,
    quantity: it.quantity,
    unitPrice: Number(it.unitPrice),
  }));

  return {
    range: { startDate: startDate.toISOString().slice(0, 10), endDate: endDate.toISOString().slice(0, 10) },
    revenueByDay: groupRevenueByDay(ordersForRevenue, startDate, endDate, returnsInRange),
    totalRevenue: computeTotalRevenue(ordersForRevenue, returnsInRange),
    totalRefunds: returnsInRange.reduce((sum, returned) => sum + getCompletedReturnAmount(returned), 0),
    ordersByStatus: countOrdersByStatus(orders),
    topProducts: rankTopProducts(itemsForRanking, 10, returnsForSalesInRange),
    stock: flagLowStock(products),
  };
}

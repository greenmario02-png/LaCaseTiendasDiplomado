import {
  groupRevenueByDay,
  computeTotalRevenue,
  countOrdersByStatus,
  rankTopProducts,
  flagLowStock,
} from '../src/services/sellerReports.service';

describe('Unit — groupRevenueByDay', () => {
  it('agrupa ingresos por día e incluye los días sin ventas en cero', () => {
    const start = new Date('2026-11-01T00:00:00Z');
    const end = new Date('2026-11-03T00:00:00Z');
    const orders = [
      { createdAt: new Date('2026-11-01T10:00:00Z'), total: 100, status: 'DELIVERED', paymentStatus: 'VERIFIED' },
      { createdAt: new Date('2026-11-01T18:00:00Z'), total: 50, status: 'DELIVERED', paymentStatus: 'VERIFIED' },
      { createdAt: new Date('2026-11-03T09:00:00Z'), total: 200, status: 'CONFIRMED', paymentStatus: 'VERIFIED' },
    ];
    const days = groupRevenueByDay(orders, start, end);
    expect(days).toEqual([
      { date: '2026-11-01', revenue: 150, orders: 2 },
      { date: '2026-11-02', revenue: 0, orders: 0 },
      { date: '2026-11-03', revenue: 200, orders: 1 },
    ]);
  });

  it('no cuenta pedidos cancelados ni sin el pago verificado', () => {
    const start = new Date('2026-11-01T00:00:00Z');
    const end = new Date('2026-11-01T00:00:00Z');
    const orders = [
      { createdAt: new Date('2026-11-01T10:00:00Z'), total: 100, status: 'CANCELLED', paymentStatus: 'VERIFIED' },
      { createdAt: new Date('2026-11-01T11:00:00Z'), total: 100, status: 'CONFIRMED', paymentStatus: 'PENDING' },
    ];
    expect(groupRevenueByDay(orders, start, end)).toEqual([{ date: '2026-11-01', revenue: 0, orders: 0 }]);
  });
});

describe('Unit — computeTotalRevenue', () => {
  it('suma solo lo no cancelado y pagado verificado', () => {
    const orders = [
      { createdAt: new Date(), total: 100, status: 'DELIVERED', paymentStatus: 'VERIFIED' },
      { createdAt: new Date(), total: 50, status: 'CANCELLED', paymentStatus: 'VERIFIED' },
      { createdAt: new Date(), total: 30, status: 'PENDING', paymentStatus: 'PENDING' },
    ];
    expect(computeTotalRevenue(orders)).toBe(100);
  });
});

describe('Unit — countOrdersByStatus', () => {
  it('cuenta todos los pedidos del rango, incluidos los cancelados', () => {
    const orders = [{ status: 'DELIVERED' }, { status: 'DELIVERED' }, { status: 'CANCELLED' }];
    const counts = countOrdersByStatus(orders);
    expect(counts).toEqual(expect.arrayContaining([
      { status: 'DELIVERED', count: 2 },
      { status: 'CANCELLED', count: 1 },
    ]));
  });
});

describe('Unit — rankTopProducts', () => {
  it('ordena por unidades vendidas de mayor a menor', () => {
    const items = [
      { productId: 1, name: 'A', quantity: 2, unitPrice: 10 },
      { productId: 2, name: 'B', quantity: 6, unitPrice: 20 },
      { productId: 1, name: 'A', quantity: 3, unitPrice: 10 },
    ];
    const ranked = rankTopProducts(items);
    expect(ranked[0]).toEqual({ productId: 2, name: 'B', quantitySold: 6, revenue: 120 });
    expect(ranked[1]).toEqual({ productId: 1, name: 'A', quantitySold: 5, revenue: 50 });
  });

  it('respeta el límite indicado', () => {
    const items = Array.from({ length: 15 }, (_, i) => ({ productId: i, name: `P${i}`, quantity: i + 1, unitPrice: 1 }));
    expect(rankTopProducts(items, 10)).toHaveLength(10);
  });
});

describe('Unit — flagLowStock', () => {
  it('marca lowStock cuando el stock está por debajo del umbral', () => {
    const products = [
      { id: 1, name: 'A', stock: 2 },
      { id: 2, name: 'B', stock: 50 },
    ];
    expect(flagLowStock(products, 5)).toEqual([
      { id: 1, name: 'A', stock: 2, lowStock: true },
      { id: 2, name: 'B', stock: 50, lowStock: false },
    ]);
  });
});

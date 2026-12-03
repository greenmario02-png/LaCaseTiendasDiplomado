import {
  computeReadRate,
  groupNotificationsByType,
  computeAvgBidsPerAuction,
  computeAvgRating,
} from '../src/services/communityStats.service';

describe('Unit - computeReadRate', () => {
  it('calcula la proporción de notificaciones leídas', () => {
    expect(computeReadRate([{ isRead: true }, { isRead: false }, { isRead: true }, { isRead: false }])).toBe(0.5);
  });

  it('devuelve cero cuando no hay notificaciones', () => {
    expect(computeReadRate([])).toBe(0);
  });

  it('devuelve uno cuando todas las notificaciones están leídas', () => {
    expect(computeReadRate([{ isRead: true }, { isRead: true }])).toBe(1);
  });
});

describe('Unit - groupNotificationsByType', () => {
  it('agrupa por tipo, ordena por cantidad y conserva el orden de primera aparición en empates', () => {
    const notifications = [
      { type: 'ORDER' },
      { type: 'MESSAGE' },
      { type: 'REVIEW' },
      { type: 'ORDER' },
      { type: 'MESSAGE' },
      { type: 'AUCTION' },
      { type: 'REVIEW' },
      { type: 'ORDER' },
      { type: 'MESSAGE' },
      { type: 'OTHER' },
      { type: 'ORDER' },
      { type: 'MESSAGE' },
      { type: 'REVIEW' },
      { type: 'ORDER' },
      { type: 'MESSAGE' },
    ];

    expect(groupNotificationsByType(notifications)).toEqual([
      { type: 'ORDER', count: 5 },
      { type: 'MESSAGE', count: 5 },
      { type: 'REVIEW', count: 3 },
      { type: 'AUCTION', count: 1 },
      { type: 'OTHER', count: 1 },
    ]);
  });

  it('devuelve como máximo los cinco tipos más frecuentes', () => {
    const notifications = [
      { type: 'A' },
      { type: 'B' },
      { type: 'C' },
      { type: 'D' },
      { type: 'E' },
      { type: 'F' },
    ];

    expect(groupNotificationsByType(notifications)).toEqual([
      { type: 'A', count: 1 },
      { type: 'B', count: 1 },
      { type: 'C', count: 1 },
      { type: 'D', count: 1 },
      { type: 'E', count: 1 },
    ]);
  });

  it('devuelve un arreglo vacío cuando no hay notificaciones', () => {
    expect(groupNotificationsByType([])).toEqual([]);
  });
});

describe('Unit - computeAvgBidsPerAuction', () => {
  it('calcula el promedio de pujas por subasta con pujas', () => {
    expect(computeAvgBidsPerAuction(12, 3)).toBe(4);
  });

  it('devuelve cero cuando ninguna subasta recibió pujas', () => {
    expect(computeAvgBidsPerAuction(0, 0)).toBe(0);
  });
});

describe('Unit - computeAvgRating', () => {
  it('calcula el promedio de calificaciones y lo redondea a dos decimales', () => {
    expect(computeAvgRating([{ rating: 4 }, { rating: 5 }, { rating: 3 }])).toBe(4);
    expect(computeAvgRating([{ rating: 5 }, { rating: 4 }])).toBe(4.5);
    expect(computeAvgRating([{ rating: 5 }, { rating: 4 }, { rating: 4 }])).toBe(4.33);
  });

  it('devuelve cero cuando no hay reseñas', () => {
    expect(computeAvgRating([])).toBe(0);
  });
});

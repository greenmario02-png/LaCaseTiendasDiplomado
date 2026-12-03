/**
 * Actividad realista sobre vendedores, productos y compradores YA EXISTENTES en la base (los que haya,
 * sin depender de seed-comunidad.ts ni seed-tarija.ts en particular): pedidos, reseñas (con sellerId
 * correcto, asociadas al vendedor real del producto), conversaciones y mensajes entre comprador y
 * vendedor, notificaciones, y pujas en las subastas activas (con la lógica real de processBid).
 *
 * - No crea cuentas nuevas: reutiliza las que ya estén en la base (rol SELLER con productos activos,
 *   rol CUSTOMER). Si no hay suficientes, avisa y sigue con lo que haya.
 * - No es estrictamente idempotente: cada corrida agrega contenido nuevo (a propósito, para ir
 *   enriqueciendo la base con el tiempo). Evita duplicar conversaciones (restricción única de
 *   [buyerId, sellerId, productId]) con try/catch.
 * - Fechas repartidas en los últimos 45 días (no todo "hoy"), para que los reportes por período se vean
 *   reales en vez de un pico artificial en la fecha de corrida.
 * - Nombres y comentarios realistas, sin apariencia de datos de prueba ("qa_...", IDs en el texto, etc.)
 *
 * Ejecutar:  npx tsx prisma/seed-interacciones.ts   (en Windows: scripts\sembrar-interacciones.ps1)
 */
import { PrismaClient, OrderStatus, PaymentStatus, NotificationType } from '@prisma/client';
import { getCommissionConfig, calculateCommission, sellerNet } from '../src/services/commission.service';
import { processBid } from '../src/services/auction.service';

const prisma = new PrismaClient();

const DIAS_VENTANA = 45;
function fechaAleatoria(diasAtras = DIAS_VENTANA): Date {
  const ms = Math.random() * diasAtras * 24 * 60 * 60 * 1000;
  return new Date(Date.now() - ms);
}
function elegir<T>(arr: T[]): T {
  return arr[Math.floor(Math.random() * arr.length)];
}
function elegirN<T>(arr: T[], n: number): T[] {
  const copia = [...arr];
  const out: T[] = [];
  while (copia.length && out.length < n) {
    out.push(copia.splice(Math.floor(Math.random() * copia.length), 1)[0]);
  }
  return out;
}
function entero(min: number, max: number): number {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

// ─── Textos realistas ──────────────────────────────────────────────────────

const RESENAS_POSITIVAS = [
  'Llegó en buen estado y antes de lo que esperaba, todo correcto.',
  'Exactamente como se describía en la publicación, muy conforme con la compra.',
  'Buena atención del vendedor, respondió rápido mis consultas antes de comprar.',
  'Precio justo y el producto cumple lo que promete. Lo recomiendo.',
  'Segunda vez que le compro a esta tienda, siempre cumplen con lo acordado.',
  'El empaque llegó bien cuidado, sin golpes ni daños.',
  'Muy buena calidad, se nota que no es una copia barata.',
  'Todo perfecto, coordinamos la entrega sin ningún problema.',
];
const RESENAS_NEUTRAS = [
  'El producto está bien, aunque tardó un poco más de lo que pensé.',
  'Cumple su función, nada extraordinario pero tampoco una mala compra.',
  'Bien en general, una de las piezas vino con una pequeña marca pero no afecta el uso.',
];
const RESENAS_NEGATIVAS = [
  'Tardó bastante en confirmarme el pedido, esperaba una respuesta más rápida.',
  'El producto no era exactamente del color que se veía en la foto.',
  'Tuve que escribir dos veces para coordinar la entrega.',
];

function comentarioReseña(rating: number): string {
  if (rating >= 4) return elegir(RESENAS_POSITIVAS);
  if (rating === 3) return elegir(RESENAS_NEUTRAS);
  return elegir(RESENAS_NEGATIVAS);
}

function ratingAleatorio(): number {
  // Distribución realista: mayoría 4-5, algo de 3, poco 1-2.
  const r = Math.random();
  if (r < 0.55) return 5;
  if (r < 0.8) return 4;
  if (r < 0.92) return 3;
  if (r < 0.97) return 2;
  return 1;
}

const PREGUNTAS_COMPRADOR = [
  '¡Hola! ¿Todavía tienes disponible este producto?',
  'Buenas, ¿hacen envío hasta mi zona o solo retiro en tienda?',
  '¿El precio es negociable si compro más de una unidad?',
  'Hola, ¿tienen otro color disponible?',
  '¿Cuánto tarda en llegar aproximadamente?',
];
const RESPUESTAS_VENDEDOR = [
  'Hola, sí, todavía tengo stock disponible.',
  'Hacemos envío a toda la ciudad, el costo depende de la zona.',
  'Por el momento el precio ya está ajustado, pero si llevas varias unidades te hago un descuento.',
  'Por ahora solo tengo ese color, pero puedo conseguir más en unos días.',
  'Normalmente de 2 a 3 días hábiles dependiendo de la zona.',
];
const CIERRES_COMPRADOR = [
  'Perfecto, muchas gracias, ya hice el pedido.',
  'Buenísimo, lo voy a pensar y te aviso.',
  'Dale, gracias por la info.',
  'Genial, te escribo cuando esté listo para comprar.',
];

async function crearConversacionConMensajes(buyerId: number, sellerId: number, productId: number | null, orderId: number | null) {
  const conversation = await prisma.conversation.create({
    data: { buyerId, sellerId, productId, orderId },
  });
  const inicio = fechaAleatoria();
  const cantidadMensajes = entero(2, 6);
  let ultimaFecha = inicio;
  const guiones = [
    { de: 'buyer', texto: elegir(PREGUNTAS_COMPRADOR) },
    { de: 'seller', texto: elegir(RESPUESTAS_VENDEDOR) },
    { de: 'buyer', texto: elegir(CIERRES_COMPRADOR) },
  ];
  for (let i = 0; i < cantidadMensajes; i++) {
    const guion = guiones[i % guiones.length];
    ultimaFecha = new Date(ultimaFecha.getTime() + entero(2, 180) * 60 * 1000);
    const esUltimoOPenultimo = i >= cantidadMensajes - 2;
    await prisma.message.create({
      data: {
        conversationId: conversation.id,
        senderId: guion.de === 'buyer' ? buyerId : sellerId,
        content: guion.texto,
        createdAt: ultimaFecha,
        // Los últimos mensajes quedan sin leer (para que la tasa de lectura no sea siempre 100%).
        readAt: esUltimoOPenultimo ? null : new Date(ultimaFecha.getTime() + entero(1, 30) * 60 * 1000),
      },
    });
  }
  await prisma.conversation.update({ where: { id: conversation.id }, data: { updatedAt: ultimaFecha } });
  return { conversation, ultimaFecha };
}

async function notificar(userId: number, type: NotificationType, title: string, message: string, refType: string, refId: number, fecha: Date, leida: boolean) {
  await prisma.notification.create({
    data: { userId, type, title, message, refType, refId, createdAt: fecha, isRead: leida },
  });
}

async function main() {
  const [sellers, customers] = await Promise.all([
    prisma.user.findMany({
      where: { role: 'SELLER', isActive: true },
      select: { id: true, storeName: true, products: { where: { isActive: true, isApproved: true }, select: { id: true, name: true, price: true } } },
    }),
    prisma.user.findMany({ where: { role: 'CUSTOMER', isActive: true }, select: { id: true } }),
  ]);
  const vendedoresConProductos = sellers.filter((s) => s.products.length > 0);
  if (vendedoresConProductos.length === 0 || customers.length === 0) {
    console.log('No hay suficientes vendedores con productos o compradores en la base; corre antes seed-comunidad.ts o seed-tarija.ts.');
    return;
  }

  const config = await getCommissionConfig();

  // ---------- PEDIDOS + RESEÑAS ----------
  const NUM_PEDIDOS = 60;
  let pedidosCreados = 0;
  let reseñasCreadas = 0;
  let notificacionesCreadas = 0;
  const estadosPonderados: OrderStatus[] = [
    ...Array(10).fill('DELIVERED'),
    ...Array(3).fill('SHIPPED'),
    ...Array(2).fill('PREPARING'),
    ...Array(2).fill('CONFIRMED'),
    ...Array(2).fill('PENDING'),
    ...Array(1).fill('CANCELLED'),
  ] as OrderStatus[];

  for (let i = 0; i < NUM_PEDIDOS; i++) {
    const seller = elegir(vendedoresConProductos);
    const buyer = elegir(customers);
    const items = elegirN(seller.products, entero(1, Math.min(3, seller.products.length)));
    if (items.length === 0) continue;
    const cantidades = items.map(() => entero(1, 3));
    const subtotal = items.reduce((acc, it, idx) => acc + Number(it.price) * cantidades[idx], 0);
    const shippingCost = entero(15, 55);
    const status = elegir(estadosPonderados);
    const paymentStatus: PaymentStatus = status === 'CANCELLED' ? 'REJECTED' : status === 'PENDING' ? 'PENDING' : 'VERIFIED';
    const commission = calculateCommission(subtotal, shippingCost, config);
    const net = sellerNet(subtotal, shippingCost, commission);
    const fechaPedido = fechaAleatoria();
    const entregado = status === 'DELIVERED';

    const order = await prisma.order.create({
      data: {
        buyerId: buyer.id,
        sellerId: seller.id,
        status,
        subtotal,
        shippingCost,
        total: subtotal + shippingCost,
        commission,
        sellerNet: net,
        paymentMethod: 'QR',
        paymentStatus,
        createdAt: fechaPedido,
        updatedAt: fechaPedido,
        deliveredAt: entregado ? new Date(fechaPedido.getTime() + entero(1, 5) * 24 * 60 * 60 * 1000) : null,
        items: { create: items.map((it, idx) => ({ productId: it.id, quantity: cantidades[idx], unitPrice: it.price })) },
      },
    });
    pedidosCreados++;

    await notificar(seller.id, NotificationType.NEW_ORDER, 'Nuevo pedido recibido', `Tienes un nuevo pedido de ${items.length} producto(s).`, 'order', order.id, fechaPedido, Math.random() < 0.85);
    notificacionesCreadas++;
    if (entregado) {
      const fechaEntrega = order.deliveredAt!;
      await notificar(buyer.id, NotificationType.ORDER_STATUS, 'Tu pedido fue entregado', 'Tu pedido fue marcado como entregado por la tienda.', 'order', order.id, fechaEntrega, Math.random() < 0.9);
      notificacionesCreadas++;

      // Reseña en ~70% de los pedidos entregados.
      if (Math.random() < 0.7) {
        const producto = elegir(items);
        const rating = ratingAleatorio();
        const fechaReseña = new Date(fechaEntrega.getTime() + entero(1, 10) * 24 * 60 * 60 * 1000);
        await prisma.review.create({
          data: {
            productId: producto.id,
            sellerId: seller.id,
            userId: buyer.id,
            orderId: order.id,
            rating,
            comment: Math.random() < 0.85 ? comentarioReseña(rating) : null,
            createdAt: fechaReseña,
          },
        });
        reseñasCreadas++;
        await notificar(seller.id, NotificationType.NEW_REVIEW, 'Nueva reseña recibida', `Un comprador calificó "${producto.name}" con ${rating} estrella(s).`, 'review', order.id, fechaReseña, Math.random() < 0.6);
        notificacionesCreadas++;
      }
    }
  }

  // ---------- CONVERSACIONES Y MENSAJES ----------
  const NUM_CONVERSACIONES = 25;
  let conversacionesCreadas = 0;
  for (let i = 0; i < NUM_CONVERSACIONES; i++) {
    const seller = elegir(vendedoresConProductos);
    const buyer = elegir(customers);
    const producto = elegir(seller.products);
    try {
      const { ultimaFecha } = await crearConversacionConMensajes(buyer.id, seller.id, producto.id, null);
      conversacionesCreadas++;
      await notificar(seller.id, NotificationType.NEW_MESSAGE, 'Tienes un mensaje nuevo', `Un comprador te escribió sobre "${producto.name}".`, 'chat', 0, ultimaFecha, Math.random() < 0.5);
      notificacionesCreadas++;
    } catch {
      // Ya existe una conversación para ese (comprador, vendedor, producto): se omite.
    }
  }

  // ---------- PUJAS EN SUBASTAS ACTIVAS ----------
  const subastasActivas = await prisma.auction.findMany({
    where: { isActive: true, endDate: { gt: new Date() } },
    select: { id: true, sellerId: true, currentPrice: true, minIncrement: true, title: true },
  });
  let pujasCreadas = 0;
  for (const subasta of subastasActivas) {
    const postores = elegirN(
      customers.filter((c) => c.id !== subasta.sellerId),
      Math.min(4, customers.length),
    );
    if (postores.length < 2) continue;
    let precio = Number(subasta.currentPrice);
    const rondas = entero(2, 5);
    let ultimoPostor: number | null = null;
    for (let r = 0; r < rondas; r++) {
      const postor = elegir(postores.filter((p) => p.id !== ultimoPostor) || postores);
      precio += Number(subasta.minIncrement) * entero(1, 3);
      try {
        await processBid(subasta.id, postor.id, precio);
        pujasCreadas++;
        ultimoPostor = postor.id;
      } catch {
        // La subasta pudo cerrar o la puja quedó obsoleta entre rondas: se omite.
        break;
      }
    }
  }

  console.log(
    `Seed de interacciones completado: ${pedidosCreados} pedidos, ${reseñasCreadas} reseñas, ` +
      `${conversacionesCreadas} conversaciones, ${pujasCreadas} pujas nuevas en ${subastasActivas.length} subastas activas, ` +
      `${notificacionesCreadas} notificaciones.`,
  );
}

main()
  .catch((e) => {
    console.error(e instanceof Error ? e.message : 'Error en el seed de interacciones');
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());

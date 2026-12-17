import { NextFunction, Response } from 'express';
import { Prisma, Role } from '@prisma/client';

import { AuthRequest } from '../middlewares/auth';
import { prisma } from '../config/database';
import { ApiError } from '../utils/errors';
import { ok, created } from '../utils/response';
import { recordAudit } from './audit.controller';
import { isInternalImagePath } from '../utils/imageSafety';
import { assertOwnPaymentQr, rereadPaymentQrText } from '../services/paymentQr.service';
import { createNotification } from '../services/notification.service';
import { getCompletedReturnAmount, getSellerReportsData } from '../services/sellerReports.service';
import { getSellerCommunityStatsData } from '../services/communityStats.service';
import { logger } from '../utils/logger';

const PRODUCT_INCLUDE = {
  seller: {
    select: {
      id: true,
      storeName: true,
      rating: true,
      locationCity: true,
      locationState: true,
      isVerified: true,
    },
  },
  category: { select: { id: true, name: true, slug: true } },
  images: {
    orderBy: { order: 'asc' as const },
    select: { id: true, url: true, isPrimary: true },
  },
  attributes: {
    include: { attributeDefinition: { select: { id: true, name: true, unit: true, type: true } } },
  },
  variants: { select: { id: true, sku: true, priceModifier: true, stock: true, attributesJson: true } },
  tags: { include: { tag: { select: { id: true, name: true, slug: true } } } },
};

/**
 * Genera el siguiente SKU secuencial con prefijo de categoría (formato: PRO-0000).
 * Solo cuenta los SKU con ese formato exacto: el catálogo puede tener otros (p. ej. "PRO-90-1" del
 * seed o importaciones) que antes se leían mal y hacían repetir siempre el mismo número (409).
 */
export async function generateSku(prefix: string): Promise<string> {
  const existing = await prisma.product.findMany({
    where: { sku: { startsWith: `${prefix}-` } },
    select: { sku: true },
  });
  let max = 0;
  for (const { sku } of existing) {
    const resto = sku.slice(prefix.length + 1); // lo que sigue a "PRO-"
    if (/^\d+$/.test(resto)) max = Math.max(max, parseInt(resto, 10));
  }
  return `${prefix}-${String(max + 1).padStart(4, '0')}`;
}

const isSkuConflict = (e: unknown) =>
  e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002' && JSON.stringify(e.meta?.target ?? '').includes('sku');

export async function createProduct(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    const userId = req.user!.id;
    const user = await prisma.user.findUnique({ where: { id: userId } });
    if (!user || user.role !== Role.SELLER) throw ApiError.forbidden('Solo los vendedores pueden publicar');
    if (!user.isApproved) throw ApiError.forbidden('Tu tienda debe ser aprobada por un administrador');
    if (user.storePaused) throw ApiError.forbidden('Tu tienda está pausada por el administrador. No puedes publicar productos por el momento');

    // La política pertenece a la tienda (dueño), también cuando publica un empleado.
    const policyOwnerId = user.storeRole === 'EMPLOYEE' ? user.storeOwnerId : userId;
    const approvalOwner = policyOwnerId && policyOwnerId !== userId
      ? await prisma.user.findUnique({ where: { id: policyOwnerId }, select: { requireProductApproval: true } })
      : user;

    // req.body ya viene filtrado por createProductSchema (lista blanca de campos)
    const { attributes, tags, images, ...data } = req.body;

    const slug = `${data.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${Date.now()}`;

    // SKU: si no viene, se genera automáticamente a partir de la categoría
    let sku = data.sku?.trim();
    const autoSku = !sku;
    let prefix = 'GEN';
    if (!sku) {
      const category = await prisma.category.findUnique({ where: { id: data.categoryId }, select: { name: true } });
      prefix = (category?.name ?? 'GEN').substring(0, 3).toUpperCase();
      sku = await generateSku(prefix);
    }

    // Si dos publicaciones simultáneas generan el mismo SKU, se reintenta con el siguiente número libre.
    let product;
    for (let intento = 0; ; intento++) {
      try {
        product = await createProductRecord(sku!);
        break;
      } catch (e) {
        if (!autoSku || !isSkuConflict(e) || intento >= 4) throw e;
        sku = await generateSku(prefix);
      }
    }

    async function createProductRecord(skuFinal: string) {
      return prisma.product.create({
      data: {
        ...data,
        sellerId: userId,
        isApproved: approvalOwner?.requireProductApproval === false,
        slug,
        sku: skuFinal,
        expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
        attributes: attributes
          ? {
              create: attributes.map((a: any) => ({
                attributeDefinitionId: a.attributeDefinitionId,
                valueText: a.valueText ?? null,
                valueNumber: a.valueNumber ?? null,
                valueBoolean: a.valueBoolean ?? null,
              })),
            }
          : undefined,
        tags: tags
          ? {
              create: tags.map((tagSlug: string) => ({
                tag: { connect: { slug: tagSlug } },
              })),
            }
          : undefined,
        images: images
          ? { create: (images as Array<{ url: string; isPrimary?: boolean }>).map((img, i) => ({ url: img.url, order: i, isPrimary: img.isPrimary ?? i === 0 })) }
          : undefined,
      },
      include: PRODUCT_INCLUDE,
      });
    }

    await recordAudit({ productId: product.id, actorId: userId, action: 'CREATED', note: `Producto creado: ${product.name}` });

    return created(res, product);
  } catch (error) {
    next(error);
  }
}

export async function updateProduct(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    const productId = Number(req.params.id);
    const product = await prisma.product.findUnique({ where: { id: productId } });
    if (!product) throw ApiError.notFound('Producto no encontrado');
    if (product.sellerId !== req.user!.id && req.user!.role !== Role.ADMIN) {
      throw ApiError.forbidden('No puedes modificar este producto');
    }

    const seller = await prisma.user.findUnique({ where: { id: req.user!.id }, select: { id: true, storePaused: true } });
    if (seller?.storePaused) throw ApiError.forbidden('Tu tienda está pausada por el administrador. No puedes modificar productos por el momento');

    // req.body ya viene filtrado por updateProductSchema (lista blanca de campos)
    const { attributes, tags, images, ...data } = req.body;
    if (!data.sku) delete data.sku; // un SKU vacío no reemplaza al existente

    // Empleados: NO pueden editar precios (solo dueño/admin de tienda o admin global)
    const isEmployee = req.user!.role === Role.SELLER && (req.user!.storeRole === 'EMPLOYEE');
    if (isEmployee) {
      const priceFields = ['price', 'originalPrice', 'salePrice', 'compareAtPrice'];
      const hasPriceChange = Object.keys(data).some((k) => priceFields.includes(k));
      if (hasPriceChange) {
        throw ApiError.forbidden('Como empleado no puedes modificar el precio del producto. Solo el administrador de la tienda.');
      }
      // Empleado: la modificación queda pendiente de aprobación del dueño
      await recordAudit({
        productId,
        actorId: req.user!.id,
        action: 'UPDATED',
        note: 'Modificación propuesta por empleado (requiere aprobación del dueño)',
      });
    }

    const updated = await prisma.$transaction(async (tx) => {
      const p = await tx.product.update({
        where: { id: productId },
        data,
        include: PRODUCT_INCLUDE,
      });

      if (attributes) {
        await tx.productAttribute.deleteMany({ where: { productId } });
        await tx.productAttribute.createMany({
          data: attributes.map((a: any) => ({
            productId,
            attributeDefinitionId: a.attributeDefinitionId,
            valueText: a.valueText ?? null,
            valueNumber: a.valueNumber ?? null,
            valueBoolean: a.valueBoolean ?? null,
          })),
        });
      }

      if (images !== undefined) {
        await tx.productImage.deleteMany({ where: { productId } });
        await tx.productImage.createMany({
          data: (images as Array<{ url: string; isPrimary?: boolean }>).map((img, i) => ({
            productId,
            url: img.url,
            order: i,
            isPrimary: img.isPrimary ?? i === 0,
          })),
        });
      }

      return p;
    });

    await recordAudit({
      productId,
      actorId: req.user!.id,
      action: 'UPDATED',
      changes: data,
      note: 'Producto modificado',
    });

    return ok(res, updated);
  } catch (error) {
    next(error);
  }
}

/**
 * Guarda (o borra, si vienen ambos campos vacíos) la traducción de name/description de un
 * producto para UN idioma. Se guarda aparte de `updateProduct` para que el vendedor pueda
 * ir completando idiomas de a uno sin tener que reenviar todo el producto.
 */
export async function setProductTranslation(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    const productId = Number(req.params.id);
    const { locale, name, description } = req.body as { locale: string; name?: string; description?: string };

    const product = await prisma.product.findUnique({ where: { id: productId } });
    if (!product) throw ApiError.notFound('Producto no encontrado');
    if (product.sellerId !== req.user!.id && req.user!.role !== Role.ADMIN) {
      throw ApiError.forbidden('No puedes modificar este producto');
    }

    const translations = (product.translations as Record<string, { name?: string; description?: string }> | null) ?? {};
    const hasContent = !!(name?.trim() || description?.trim());
    if (hasContent) {
      translations[locale] = {
        ...(name?.trim() ? { name: name.trim() } : {}),
        ...(description?.trim() ? { description: description.trim() } : {}),
      };
    } else {
      delete translations[locale];
    }

    const updated = await prisma.product.update({
      where: { id: productId },
      data: { translations },
      include: PRODUCT_INCLUDE,
    });

    return ok(res, updated);
  } catch (error) {
    next(error);
  }
}

export async function deleteProduct(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    const productId = Number(req.params.id);
    const product = await prisma.product.findUnique({ where: { id: productId } });
    if (!product) throw ApiError.notFound('Producto no encontrado');
    if (product.sellerId !== req.user!.id && req.user!.role !== Role.ADMIN) {
      throw ApiError.forbidden('No puedes eliminar este producto');
    }
    // Empleados: NO pueden eliminar productos (solo dueño/admin de tienda o admin global)
    const isEmployee = req.user!.role === Role.SELLER && req.user!.storeRole === 'EMPLOYEE';
    if (isEmployee) {
      throw ApiError.forbidden('Como empleado no puedes eliminar productos. Solo el administrador de la tienda.');
    }

    await prisma.product.update({ where: { id: productId }, data: { isActive: false } });
    await recordAudit({ productId, actorId: req.user!.id, action: 'DELETED', note: 'Producto eliminado (soft delete)' });
    return ok(res, { message: 'Producto eliminado' });
  } catch (error) {
    next(error);
  }
}

export async function reactivateProduct(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    const productId = Number(req.params.id);
    const product = await prisma.product.findUnique({ where: { id: productId } });
    if (!product) throw ApiError.notFound('Producto no encontrado');
    if (product.sellerId !== req.user!.id) throw ApiError.forbidden('No tienes permiso para reactivar este producto');

    // Restaurar un borrado lógico no consume el límite reservado para renovaciones por vencimiento.
    if (!product.isActive) {
      const lastLifecycleAudit = await prisma.productAudit.findFirst({
        where: { productId, action: { in: ['DELETED', 'DEACTIVATED', 'ACTIVATED', 'REACTIVATED'] } },
        orderBy: { createdAt: 'desc' },
        select: { action: true },
      });
      if (lastLifecycleAudit?.action === 'DELETED') {
        await prisma.product.update({
          where: { id: productId },
          data: { isActive: true, expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000) },
        });
        await recordAudit({
          productId,
          actorId: req.user!.id,
          action: 'REACTIVATED',
          note: 'Producto reactivado tras borrado lógico',
        });
        return ok(res, { message: 'Producto reactivado' });
      }
    }

    const { reactivateProduct: doReactivate } = await import('../services/expiration.service');
    const result = await doReactivate(productId, req.user!.id);
    await recordAudit({
      productId,
      actorId: req.user!.id,
      action: 'REACTIVATED',
      note: `Producto reactivado (restantes: ${result.reactivationLeft})`,
    });
    return ok(res, {
      message: `Producto reactivado por 30 días. Reactivaciones restantes: ${result.reactivationLeft}`,
      reactivationLeft: result.reactivationLeft,
    });
  } catch (error) {
    next(error);
  }
}

export async function listSellerProducts(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    const sellerId = req.user!.id;
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(50, Math.max(1, Number(req.query.limit) || 20));

    // Búsqueda opcional por nombre o SKU (usado por el lector de código de barras)
    const search = typeof req.query.search === 'string' && req.query.search.trim() ? req.query.search.trim() : undefined;
    const where: Prisma.ProductWhereInput = { sellerId };
    if (search) {
      where.OR = [
        { name: { contains: search, mode: 'insensitive' } },
        { sku: { contains: search, mode: 'insensitive' } },
      ];
    }

    const [products, total] = await Promise.all([
      prisma.product.findMany({
        where,
        skip: (page - 1) * limit,
        take: limit,
        orderBy: { createdAt: 'desc' },
        include: PRODUCT_INCLUDE,
      }),
      prisma.product.count({ where }),
    ]);

    return res.json({
      data: products,
      meta: { page, limit, total, totalPages: Math.ceil(total / limit) },
    });
  } catch (error) {
    next(error);
  }
}

export async function getSellerDashboard(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    const sellerId = req.user!.id;

    const days30 = new Date(Date.now() - 30 * 86400000);

    const [
      totalProducts,
      activeProducts,
      pendingProducts,
      totalSales,
      totalRevenue,
      recentOrders,
      salesRaw,
      completedReturnsRaw,
      ordersByStatus,
      unreadMessages,
      sellerInfo,
      customersServed,
      sellerCommunity,
    ] =
      await Promise.all([
        prisma.product.count({ where: { sellerId } }),
        prisma.product.count({ where: { sellerId, isActive: true, isApproved: true } }),
        prisma.product.count({ where: { sellerId, isApproved: false, isActive: true } }),
        prisma.order.count({ where: { sellerId, status: { not: 'CANCELLED' } } }),
        prisma.order.aggregate({
          where: { sellerId, status: { not: 'CANCELLED' }, paymentStatus: 'VERIFIED' },
          _sum: { total: true },
        }),
        prisma.order.findMany({
          where: { sellerId },
          take: 10,
          orderBy: { createdAt: 'desc' },
          include: { buyer: { select: { firstName: true, lastName: true } }, items: { include: { product: { select: { name: true, images: { take: 1 } } } } } },
        }),
        prisma.order.findMany({
          where: { sellerId, status: { not: 'CANCELLED' }, paymentStatus: 'VERIFIED', createdAt: { gte: days30 } },
          select: { createdAt: true, total: true },
        }),
        prisma.returnRequest.findMany({
          where: { sellerId, status: 'COMPLETED', order: { status: { not: 'CANCELLED' }, paymentStatus: 'VERIFIED' } },
          select: {
            updatedAt: true,
            refundAmount: true,
            orderItem: { select: { productId: true, quantity: true, unitPrice: true } },
          },
        }),
        prisma.order.groupBy({ by: ['status'], where: { sellerId }, _count: true }),
        prisma.conversation
          .findMany({
            where: { sellerId },
            select: { id: true, messages: { where: { senderId: { not: sellerId }, readAt: null }, select: { id: true } } },
          })
          .then((convs) => convs.reduce((acc, c) => acc + c.messages.length, 0)),
        prisma.user.findUnique({
          where: { id: sellerId },
          select: { rating: true, totalSales: true, storeName: true, storeLogo: true, isVerified: true },
        }),
        prisma.conversation.count({ where: { sellerId } }),
        getSellerCommunityStatsData(sellerId),
      ]);

    const completedReturns = completedReturnsRaw.map((returned) => ({
      updatedAt: returned.updatedAt,
      refundAmount: returned.refundAmount === null ? null : Number(returned.refundAmount),
      productId: returned.orderItem.productId,
      quantity: returned.orderItem.quantity,
      unitPrice: Number(returned.orderItem.unitPrice),
    }));
    const totalRefunds = completedReturns.reduce((sum, returned) => sum + getCompletedReturnAmount(returned), 0);

    // Ventas por día (serie de 30 días con ceros)
    const salesByDay: { date: string; revenue: number; orders: number }[] = [];
    const byDay = new Map<string, { revenue: number; orders: number }>();
    for (const o of salesRaw) {
      const key = o.createdAt.toISOString().slice(0, 10);
      const cur = byDay.get(key) ?? { revenue: 0, orders: 0 };
      cur.revenue += Number(o.total);
      cur.orders += 1;
      byDay.set(key, cur);
    }
    for (const returned of completedReturns) {
      if (returned.updatedAt < days30) continue;
      const key = returned.updatedAt.toISOString().slice(0, 10);
      const cur = byDay.get(key) ?? { revenue: 0, orders: 0 };
      cur.revenue -= getCompletedReturnAmount(returned);
      byDay.set(key, cur);
    }
    for (let i = 29; i >= 0; i--) {
      const d = new Date(Date.now() - i * 86400000);
      const key = d.toISOString().slice(0, 10);
      salesByDay.push({ date: key, revenue: byDay.get(key)?.revenue ?? 0, orders: byDay.get(key)?.orders ?? 0 });
    }

    // Top productos del vendedor por unidades vendidas
    const topProductsRaw = await prisma.orderItem.groupBy({
      by: ['productId'],
      where: {
        isGift: false,
        product: { sellerId },
        order: { status: { not: 'CANCELLED' }, paymentStatus: 'VERIFIED' },
      },
      _sum: { quantity: true },
      orderBy: { _sum: { quantity: 'desc' } },
    });
    const returnedUnitsByProduct = new Map<number, number>();
    for (const returned of completedReturns) {
      returnedUnitsByProduct.set(
        returned.productId,
        (returnedUnitsByProduct.get(returned.productId) ?? 0) + returned.quantity,
      );
    }
    const topProductQuantities = topProductsRaw
      .map((item) => ({
        productId: item.productId,
        totalSold: Math.max(0, (item._sum.quantity ?? 0) - (returnedUnitsByProduct.get(item.productId) ?? 0)),
      }))
      .filter((item) => item.totalSold > 0)
      .sort((a, b) => b.totalSold - a.totalSold)
      .slice(0, 5);
    const topProductsFound = await prisma.product.findMany({
      where: { id: { in: topProductQuantities.map((item) => item.productId) } },
      select: { id: true, name: true, price: true, stock: true, images: { take: 1, select: { url: true } } },
    });
    const topProductsMap = new Map(topProductsFound.map((product) => [product.id, product]));
    const topProducts = topProductQuantities.flatMap((item) => {
      const product = topProductsMap.get(item.productId);
      return product ? [{ ...product, totalSold: item.totalSold }] : [];
    });

    // Ventas de la semana y mes para comparación
    const weekStart = new Date(Date.now() - 7 * 86400000);
    const monthStart = new Date(Date.now() - 30 * 86400000);
    const refundSince = (date: Date) =>
      completedReturns
        .filter((returned) => returned.updatedAt >= date)
        .reduce((sum, returned) => sum + getCompletedReturnAmount(returned), 0);
    const revenueWeek = salesRaw.filter((o) => o.createdAt >= weekStart).reduce((acc, o) => acc + Number(o.total), 0) - refundSince(weekStart);
    const revenueMonth = salesRaw.filter((o) => o.createdAt >= monthStart).reduce((acc, o) => acc + Number(o.total), 0) - refundSince(monthStart);

    return ok(res, {
      totalProducts,
      activeProducts,
      pendingProducts,
      totalSales,
      totalRevenue: Number(totalRevenue._sum.total ?? 0) - totalRefunds,
      totalRefunds,
      revenueWeek,
      revenueMonth,
      recentOrders,
      salesByDay,
      ordersByStatus,
      unreadMessages,
      topProducts,
      sellerInfo,
      customersServed,
      community: sellerCommunity,
    });
  } catch (error) {
    next(error);
  }
}

/** Reportes: ventas por periodo, productos más vendidos, existencias, pedidos por estado e ingresos,
 * con rango de fechas elegible (por defecto, los últimos 30 días) para imprimir o exportar a PDF. */
export async function getSellerReports(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    const sellerId = req.user!.id;
    const { startDate, endDate } = req.query as { startDate?: Date; endDate?: Date };
    const end = endDate ?? new Date();
    const start = startDate ?? new Date(end.getTime() - 29 * 86400000);
    if (start > end) throw ApiError.badRequest('La fecha de inicio debe ser anterior a la fecha de fin');

    const data = await getSellerReportsData(sellerId, start, end);
    return ok(res, data);
  } catch (error) {
    next(error);
  }
}

// Antifraude: no se puede cambiar el nombre ni la ubicación de la tienda más de una vez cada
// tantos días, para que un vendedor no pueda "resetear" su identidad justo después de una estafa.
const STORE_IDENTITY_COOLDOWN_DAYS = 30;
const LOCATION_FIELDS = ['locationCity', 'locationState', 'latitude', 'longitude'] as const;
const STORE_IMAGE_FIELDS = new Set(['storeLogo', 'storeBanner', 'profileImage']);

function daysLeft(changedAt: Date | null, cooldownDays: number): number {
  if (!changedAt) return 0;
  const elapsedMs = Date.now() - changedAt.getTime();
  const remainingMs = cooldownDays * 86400000 - elapsedMs;
  return remainingMs > 0 ? Math.ceil(remainingMs / 86400000) : 0;
}

export async function updateSellerProfile(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    const userId = req.user!.id;
    if (req.body.requireProductApproval !== undefined && (req.user!.role !== Role.SELLER || req.user!.storeRole !== 'OWNER')) {
      throw ApiError.forbidden('Solo el dueño de la tienda puede cambiar la aprobación automática de productos');
    }
    const allowed = [
      'requireProductApproval',
      'storeName',
      'storeDescription',
      'storeLogo',
      'storeBanner',
      'profileImage',
      'bio',
      'storeCategory',
      'country',
      'locationCity',
      'locationState',
      'locationPostalCode',
      'storeAddress',
      'latitude',
      'longitude',
      'youtubeUrl',
      'tiktokUrl',
      'instagramUrl',
      'facebookUrl',
      'whatsappPhone',
      'phone',
      'paymentQrUrl',
      'freeShippingThreshold',
    ];
    const current = await prisma.user.findUnique({
      where: { id: userId },
      select: {
        storeName: true, locationCity: true, locationState: true, latitude: true, longitude: true, storeNameChangedAt: true, storeLocationChangedAt: true,
        paymentQrUrl: true, storeLogo: true, storeBanner: true, profileImage: true,
      },
    });
    if (!current) throw ApiError.notFound('Usuario no encontrado');

    const data: Prisma.UserUpdateInput = {};
    // Un QR nuevo nunca se aplica solo: queda pendiente hasta que un admin lo apruebe (ver abajo).
    let pendingQrUrl: string | undefined;
    for (const key of allowed) {
      if (req.body[key] !== undefined) {
        // Un campo que no cambia ('' y null cuentan igual) no se valida ni se reescribe.
        if (key in current && (req.body[key] ?? '') === ((current as Record<string, unknown>)[key] ?? '')) continue;
        // QR de cobro: solo un archivo subido por el propio usuario (POST /api/payout-account/qr-image); nunca un enlace.
        // Quitar el QR es instantáneo (no hay contenido nuevo que vetar); ponerlo/cambiarlo queda pendiente de aprobación.
        if (key === 'paymentQrUrl') {
          if (!req.body[key]) {
            (data as any).paymentQrUrl = null;
            (data as any).pendingPaymentQrUrl = null;
            (data as any).pendingPaymentQrText = null;
            (data as any).pendingPaymentQrRequestedAt = null;
          } else {
            pendingQrUrl = assertOwnPaymentQr(req.body[key], userId);
          }
          continue;
        }
        // Imágenes de la tienda: solo archivos subidos a la plataforma, nunca enlaces externos.
        if (STORE_IMAGE_FIELDS.has(key) && req.body[key] && !isInternalImagePath(req.body[key])) {
          throw new ApiError(400, 'IMAGE_URL_NOT_ALLOWED', 'Sube la imagen con el botón «Subir imagen»: no se aceptan enlaces.');
        }
        if (key === 'freeShippingThreshold' && req.body[key] !== null && req.body[key] !== '') {
          (data as any)[key] = Number(req.body[key]);
        } else if (key === 'storeAddress') {
          // Vacía = la tienda no ofrece retiro en tienda.
          (data as any)[key] = typeof req.body[key] === 'string' && req.body[key].trim() ? req.body[key].trim() : null;
        } else if (key === 'latitude' || key === 'longitude') {
          (data as any)[key] = req.body[key] === '' || req.body[key] === null ? null : Number(req.body[key]);
        } else {
          (data as any)[key] = req.body[key];
        }
      }
    }

    if (data.storeName !== undefined && data.storeName !== current.storeName) {
      const left = daysLeft(current.storeNameChangedAt, STORE_IDENTITY_COOLDOWN_DAYS);
      if (left > 0) {
        throw ApiError.forbidden(`Ya cambiaste el nombre de tu tienda hace poco. Puedes volver a hacerlo en ${left} día${left === 1 ? '' : 's'}.`);
      }
      data.storeNameChangedAt = new Date();
    }

    const locationChanged = LOCATION_FIELDS.some((key) => (data as any)[key] !== undefined && (data as any)[key] !== current[key]);
    if (locationChanged) {
      const left = daysLeft(current.storeLocationChangedAt, STORE_IDENTITY_COOLDOWN_DAYS);
      if (left > 0) {
        throw ApiError.forbidden(`Ya cambiaste la ubicación de tu tienda hace poco. Puedes volver a hacerlo en ${left} día${left === 1 ? '' : 's'}.`);
      }
      data.storeLocationChangedAt = new Date();
    }

    if (pendingQrUrl) {
      (data as any).pendingPaymentQrUrl = pendingQrUrl;
      (data as any).pendingPaymentQrText = await rereadPaymentQrText(pendingQrUrl);
      (data as any).pendingPaymentQrRequestedAt = new Date();
    }

    const user = await prisma.user.update({ where: { id: userId }, data });
    if (data.paymentQrUrl === null) {
      // Quitar el QR es instantáneo: se avisa al dueño por si no fue él.
      logger.info('QR de cobro eliminado', { userId });
      try {
        await createNotification({
          userId,
          type: 'SYSTEM',
          title: 'QR de cobro eliminado',
          message: 'Se quitó el QR de cobro de tu tienda. Si no fuiste tú, cambia tu contraseña y revisa tus datos de pago.',
          refType: 'seller',
          refId: userId,
        });
      } catch {
        /* el aviso no debe impedir guardar */
      }
    } else if (pendingQrUrl) {
      // Un QR nuevo queda pendiente hasta que un admin lo revise (ver aprobarPaymentQr/rechazarPaymentQr).
      logger.info('QR de cobro enviado a aprobación', { userId });
      try {
        await createNotification({
          userId,
          type: 'SYSTEM',
          title: 'QR de cobro enviado a revisión',
          message: 'Tu nuevo QR de cobro quedó pendiente de aprobación. Mientras tanto, los compradores siguen viendo el QR anterior (si tenías uno).',
          refType: 'seller',
          refId: userId,
        });
      } catch {
        /* el aviso no debe impedir guardar */
      }
    }
    if (req.user!.role !== Role.SELLER || req.user!.storeRole !== 'OWNER') {
      const { requireProductApproval: _hiddenApprovalSetting, ...profile } = user;
      return ok(res, profile);
    }
    return ok(res, user);
  } catch (error) {
    next(error);
  }
}

/** Solicitudes de compradores privilegiados pendientes para la tienda. */
export async function listPrivilegedRequests(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    const requests = await prisma.privilegedBuyer.findMany({
      where: { sellerId: req.user!.id, status: 'PENDING' },
      orderBy: { createdAt: 'desc' },
      include: { buyer: { select: { id: true, firstName: true, lastName: true, email: true, totalSales: true, createdAt: true } } },
    });
    return ok(res, requests);
  } catch (error) {
    next(error);
  }
}

/** Lista de compradores privilegiados aprobados de la tienda. */
export async function listPrivilegedBuyers(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    const buyers = await prisma.privilegedBuyer.findMany({
      where: { sellerId: req.user!.id, status: 'APPROVED' },
      orderBy: { approvedAt: 'desc' },
      include: { buyer: { select: { id: true, firstName: true, lastName: true, email: true } } },
    });
    return ok(res, buyers);
  } catch (error) {
    next(error);
  }
}

/** El vendedor aprueba o rechaza una solicitud de comprador privilegiado. */
export async function respondPrivilegedRequest(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    const { id } = req.params;
    const decision = req.body.decision as 'APPROVED' | 'REJECTED';
    if (!['APPROVED', 'REJECTED'].includes(decision)) throw ApiError.badRequest('Decisión inválida');

    const rel = await prisma.privilegedBuyer.findUnique({ where: { id: Number(id) } });
    if (!rel) throw ApiError.notFound('Solicitud no encontrada');
    if (rel.sellerId !== req.user!.id) throw ApiError.forbidden('No tienes permiso');

    const updated = await prisma.privilegedBuyer.update({
      where: { id: rel.id },
      data: { status: decision, approvedAt: decision === 'APPROVED' ? new Date() : null },
    });
    return ok(res, updated);
  } catch (error) {
    next(error);
  }
}

/** El vendedor solicita el sello de vendedor verificado (paga suscripción y presenta NIT/documentos). */
export async function requestVerification(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    const { nit, note, documentUrl } = req.body;
    if (!nit || !nit.trim()) throw ApiError.badRequest('El NIT es obligatorio');
    if (nit.trim().length < 6) throw ApiError.badRequest('El NIT debe tener al menos 6 caracteres');

    const updated = await prisma.user.update({
      where: { id: req.user!.id },
      data: { nit: nit.trim(), verificationNote: note || null, isVerificationRequested: true },
    });
    return ok(res, {
      message: 'Solicitud de verificación enviada. El administrador revisará tus documentos.',
      isVerificationRequested: updated.isVerificationRequested,
      isVerified: updated.isVerified,
      documentUrl: documentUrl || null,
    });
  } catch (error) {
    next(error);
  }
}

/** Estado de la verificación de la tienda del vendedor. */
export async function verificationStatus(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    const user = await prisma.user.findUnique({
      where: { id: req.user!.id },
      select: { isVerified: true, isVerificationRequested: true, nit: true, verificationNote: true },
    });
    return ok(res, user);
  } catch (error) {
    next(error);
  }
}

/**
 * Copia los datos de un producto existente (de cualquier tienda) para precargar
 * un formulario nuevo. NO copia imagen ni precio: el vendedor debe poner los suyos.
 * Registra la acción en el audit trail como COPIED (para detectar copias masivas).
 */
export async function copyProduct(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    const productId = Number(req.body?.productId);
    if (!Number.isInteger(productId)) throw ApiError.badRequest('El ID del producto a copiar es obligatorio');

    const source = await prisma.product.findUnique({
      where: { id: productId },
      select: {
        name: true,
        description: true,
        condition: true,
        categoryId: true,
        warrantyInfo: true,
        attributes: { select: { attributeDefinitionId: true, valueText: true, valueNumber: true, valueBoolean: true } },
      },
    });
    if (!source) throw ApiError.notFound('Producto no encontrado');

    await recordAudit({
      productId,
      actorId: req.user!.id,
      action: 'COPIED',
      note: `Producto copiado para re-publicación: ${source.name}`,
    });

    return ok(res, {
      name: source.name,
      description: source.description,
      condition: source.condition,
      categoryId: source.categoryId,
      warrantyInfo: source.warrantyInfo,
      attributes: source.attributes.map((a) => ({
        attributeDefinitionId: a.attributeDefinitionId,
        valueText: a.valueText,
        valueNumber: a.valueNumber,
        valueBoolean: a.valueBoolean,
      })),
    });
  } catch (error) {
    next(error);
  }
}

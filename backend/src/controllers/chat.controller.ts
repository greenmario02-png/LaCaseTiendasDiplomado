import { NextFunction, Response } from 'express';

import { AuthRequest } from '../middlewares/auth';
import { prisma } from '../config/database';
import { ok, created } from '../utils/response';
import { ApiError } from '../utils/errors';
import { Role } from '@prisma/client';
import * as chat from '../services/chat/chat.service';
import { getIcebreakers, getNoSaleReplies, getFollowUps, getRegionName } from '../data/bolivianismos';

const CONVERSATION_INCLUDE = chat.CONVERSATION_INCLUDE;
const isParticipant = chat.isParticipant;

/**
 * Crea o reutiliza una conversación entre comprador y vendedor.
 * Si se asocia a un producto, la conversación es única por (buyer, seller, product).
 * Si no, se usa la conversación general (productId = null).
 */
export async function createOrGetConversation(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    const { sellerId, productId } = req.body;
    const userId = req.user!.id;
    if (!sellerId) throw ApiError.badRequest('sellerId obligatorio');
    if (sellerId === userId) throw ApiError.badRequest('No puedes chatear con tu propia tienda');

    const seller = await prisma.user.findFirst({ where: { id: sellerId, isActive: true } });
    if (!seller) throw ApiError.notFound('Usuario no encontrado');

    let product = null;
    if (productId) {
      product = await prisma.product.findUnique({ where: { id: productId } });
      if (!product) throw ApiError.notFound('Producto no encontrado');
      if (product.sellerId !== sellerId) throw ApiError.badRequest('El producto no pertenece a ese vendedor');
    }

    let conversation = await prisma.conversation.findFirst({
      where: {
        buyerId: userId,
        sellerId,
        // La conversacion general (sin producto) nunca es la de un pedido: esa se abre con /order/:orderId/open.
        ...(productId ? { productId } : { productId: null, orderId: null }),
      },
    });

    if (!conversation) {
      conversation = await prisma.conversation.create({
        data: { buyerId: userId, sellerId, productId: productId || null },
      });
    }

    const conversationWithDetails = await prisma.conversation.findUnique({
      where: { id: conversation.id },
      include: CONVERSATION_INCLUDE,
    });

    return ok(res, conversationWithDetails);
  } catch (error) {
    next(error);
  }
}

export async function listConversations(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    return ok(res, await chat.listConversations(req.user!.id));
  } catch (error) {
    next(error);
  }
}

/** GET /api/chat/:id?before=<id>&limit=30 — pagina hacia atras; la primera pagina marca leidos. */
export async function getConversation(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    const q = req.query as { before?: number; limit?: number };
    return ok(res, await chat.getConversationPage(req.user!.id, Number(req.params.id), { before: q.before, limit: q.limit }));
  } catch (error) {
    next(error);
  }
}

/** POST /api/chat/:id/messages — idempotente por clientId (un reintento devuelve 200 con el mismo mensaje). */
export async function sendMessage(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    const r = await chat.sendText(req.user!.id, Number(req.params.id), req.body);
    return r.created ? created(res, r.message) : ok(res, r.message);
  } catch (error) {
    next(error);
  }
}

export async function unreadCount(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    const userId = req.user!.id;
    const count = await prisma.message.count({
      where: {
        conversation: { OR: [{ buyerId: userId }, { sellerId: userId }] },
        senderId: { not: userId },
        readAt: null,
        deletedForAllAt: null,
        hiddenFor: { none: { userId } },
      },
    });
    return ok(res, { count });
  } catch (error) {
    next(error);
  }
}

/**
 * Frases para iniciar una conversación, según la región y el rol del usuario EN esa conversación.
 * `conversationId` es opcional (query param) por retrocompatibilidad: sin él, cae al comportamiento
 * anterior (perspectiva de comprador, región de la propia ciudad del usuario). Con él, se calcula
 * `isBuyer` igual que en `getChatSuggestions` y se usa la región del OTRO participante.
 * GET /api/chat/icebreakers?conversationId=123
 */
export async function getChatIcebreakers(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    const userId = req.user!.id;
    const conversationId = Number(req.query.conversationId);

    if (Number.isInteger(conversationId) && conversationId > 0) {
      const conversation = await prisma.conversation.findUnique({
        where: { id: conversationId },
        include: {
          buyer: { select: { id: true, locationCity: true, locationState: true } },
          seller: { select: { id: true, locationCity: true, locationState: true } },
        },
      });
      if (!conversation) throw ApiError.notFound('Conversación no encontrada');
      if (!isParticipant(userId, conversation)) throw ApiError.forbidden('No participas en esta conversación');

      // Defensa extra: son frases para ABRIR charla. Si la conversación ya tiene al menos un
      // mensaje, nunca se devuelven, pase lo que pase en el cliente (evita que un bug de UI las
      // deje visibles en una conversación que ya es mutua).
      const hasMessages = await prisma.message.findFirst({ where: { conversationId }, select: { id: true } });
      if (hasMessages) return ok(res, { region: null, icebreakers: [], noSaleReplies: [], followUps: [] });

      const isBuyer = conversation.buyerId === userId;
      const otherCity = isBuyer
        ? conversation.seller.locationCity ?? conversation.seller.locationState
        : conversation.buyer.locationCity ?? conversation.buyer.locationState;

      return ok(res, {
        region: getRegionName(otherCity),
        icebreakers: getIcebreakers(otherCity, isBuyer),
        noSaleReplies: getNoSaleReplies(otherCity, isBuyer),
        followUps: getFollowUps(otherCity, isBuyer),
      });
    }

    // Retrocompatibilidad: sin conversationId, comportamiento anterior (perspectiva de comprador).
    const user = await prisma.user.findUnique({ where: { id: userId } });
    const city = user?.locationCity ?? user?.locationState ?? null;
    return ok(res, {
      region: getRegionName(city),
      icebreakers: getIcebreakers(city, true),
      noSaleReplies: getNoSaleReplies(city, true),
      followUps: getFollowUps(city, true),
    });
  } catch (error) {
    next(error);
  }
}

/**
 * Sugerencias de seguimiento / cierre para una conversación con inactividad.
 * Si el último mensaje tiene más de `inactivityMinutes` (default 10), devuelve
 * `inactive: true` con frases de seguimiento (followUps) para "despertar" la conversación,
 * y siempre devuelve `noSaleReplies` para cerrar sin compra.
 * GET /api/chat/:id/suggestions
 */
export async function getChatSuggestions(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    const conversationId = Number(req.params.id);
    const conversation = await prisma.conversation.findUnique({
      where: { id: conversationId },
      include: {
        buyer: { select: { id: true, locationCity: true, locationState: true } },
        seller: { select: { id: true, storeName: true, locationCity: true, locationState: true } },
        messages: { orderBy: { createdAt: 'desc' }, take: 1, select: { createdAt: true } },
      },
    });
    if (!conversation) throw ApiError.notFound('Conversación no encontrada');
    if (!isParticipant(req.user!.id, conversation)) throw ApiError.forbidden('No participás en esta conversación');

    const inactivityMinutes = Number(req.query.inactivityMinutes ?? 10);
    const lastMessage = conversation.messages[0];
    const lastAt = lastMessage ? lastMessage.createdAt.getTime() : Date.now();
    const elapsedMinutes = Math.max(0, (Date.now() - lastAt) / 60000);
    const inactive = elapsedMinutes >= inactivityMinutes;

    // Región del OTRO participante (si soy comprador → región del vendedor; si soy vendedor → región del comprador)
    const isBuyer = conversation.buyerId === req.user!.id;
    const otherCity = isBuyer
      ? conversation.seller.locationCity ?? conversation.seller.locationState
      : conversation.buyer.locationCity ?? conversation.buyer.locationState;

    return ok(res, {
      region: getRegionName(otherCity),
      inactive,
      elapsedMinutes: Math.round(elapsedMinutes),
      followUps: getFollowUps(otherCity, isBuyer),
      noSaleReplies: getNoSaleReplies(otherCity, isBuyer),
    });
  } catch (error) {
    next(error);
  }
}

/**
 * Exporta una conversación a CSV (atención al cliente / tickets).
 * Cualquier participante de la conversación (o un empleado de la tienda del vendedor)
 * puede exportarla.
 */export async function exportConversation(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    const conversationId = Number(req.params.id);
    const conversation = await prisma.conversation.findUnique({
      where: { id: conversationId },
      include: {
        buyer: { select: { id: true, firstName: true, lastName: true, email: true } },
        seller: { select: { id: true, storeName: true, email: true, storeOwnerId: true } },
        product: { select: { id: true, name: true } },
        messages: {
          orderBy: { createdAt: 'asc' },
          include: { sender: { select: { id: true, firstName: true, lastName: true, email: true, role: true } } },
        },
      },
    });
    if (!conversation) throw ApiError.notFound('Conversación no encontrada');

    // Permiso: participante, o empleado/admin de la tienda del vendedor, o admin global
    const isParticipant = conversation.buyerId === req.user!.id || conversation.sellerId === req.user!.id;
    const isGlobalAdmin = req.user!.role === Role.ADMIN;
    const isTeamMember =
      (req.user!.role === Role.SELLER || req.user!.role === Role.SELLER) &&
      (req.user!.id === conversation.sellerId || req.user!.storeOwnerId === conversation.sellerId);
    if (!isParticipant && !isGlobalAdmin && !isTeamMember) {
      throw ApiError.forbidden('No tienes permiso para exportar esta conversación');
    }

    const senderName = (m: any) =>
      m.sender ? `${m.sender.firstName ?? ''} ${m.sender.lastName ?? ''}`.trim() || m.sender.email : 'desconocido';
    const rows = [
      'fecha,remitente,rol,contenido',
      ...conversation.messages.map(
        (m: any) =>
          `"${new Date(m.createdAt).toISOString()}","${senderName(m).replaceAll('"', '""')}","${m.sender?.role ?? ''}","${(m.content ?? '').replaceAll('"', '""')}"`,
      ),
    ];

    const csv = rows.join('\r\n');
    const filename = `conversacion-${conversationId}-${new Date().toISOString().slice(0, 10)}.csv`;
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    return res.send(Buffer.from('\uFEFF' + csv, 'utf8'));
  } catch (error) {
    next(error);
  }
}

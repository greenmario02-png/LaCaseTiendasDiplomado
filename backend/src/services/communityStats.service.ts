import { prisma } from '../config/database';

export function computeReadRate(notifications: { isRead: boolean }[]): number {
  if (notifications.length === 0) return 0;
  return notifications.filter((notification) => notification.isRead).length / notifications.length;
}

export function groupNotificationsByType(notifications: { type: string }[]): { type: string; count: number }[] {
  const counts = new Map<string, number>();

  for (const notification of notifications) {
    counts.set(notification.type, (counts.get(notification.type) ?? 0) + 1);
  }

  // Map conserva el orden de primera aparición; el índice mantiene ese orden en los empates.
  return Array.from(counts.entries())
    .map(([type, count], index) => ({ type, count, index }))
    .sort((a, b) => b.count - a.count || a.index - b.index)
    .slice(0, 5)
    .map(({ type, count }) => ({ type, count }));
}

export function computeAvgBidsPerAuction(bidsCount: number, auctionsWithBidsCount: number): number {
  if (auctionsWithBidsCount === 0) return 0;
  return bidsCount / auctionsWithBidsCount;
}

export function computeAvgRating(reviews: { rating: number }[]): number {
  if (reviews.length === 0) return 0;

  const average = reviews.reduce((sum, review) => sum + review.rating, 0) / reviews.length;
  return Math.round(average * 100) / 100;
}

export interface CommunityStatsResult {
  conversationsTotal: number;
  conversationsActive: number;
  messagesTotal: number;
  notificationsTotal: number;
  notificationsByType: { type: string; count: number }[];
  notificationsReadRate: number;
  bidsTotal: number;
  avgBidsPerAuction: number;
  reviewsTotal: number;
  reviewsAvgRating: number;
}

export async function getCommunityStatsData(days = 30): Promise<CommunityStatsResult> {
  const cutoff = new Date(Date.now() - days * 86400000);

  const [
    conversationsTotal,
    conversationsActive,
    messagesTotal,
    notificationsTotal,
    notifications,
    auctionsWithBids,
    bidsTotal,
    reviewsTotal,
    reviews,
  ] = await Promise.all([
    prisma.conversation.count(),
    prisma.conversation.count({ where: { updatedAt: { gte: cutoff } } }),
    prisma.message.count({ where: { createdAt: { gte: cutoff } } }),
    prisma.notification.count({ where: { createdAt: { gte: cutoff } } }),
    prisma.notification.findMany({
      where: { createdAt: { gte: cutoff } },
      select: { isRead: true, type: true },
    }),
    prisma.auctionBid.groupBy({
      by: ['auctionId'],
      where: { createdAt: { gte: cutoff } },
      _count: { _all: true },
    }),
    prisma.auctionBid.count({ where: { createdAt: { gte: cutoff } } }),
    prisma.review.count({ where: { createdAt: { gte: cutoff } } }),
    prisma.review.findMany({
      where: { createdAt: { gte: cutoff } },
      select: { rating: true },
    }),
  ]);

  return {
    conversationsTotal,
    conversationsActive,
    messagesTotal,
    notificationsTotal,
    notificationsByType: groupNotificationsByType(notifications),
    notificationsReadRate: computeReadRate(notifications),
    bidsTotal,
    avgBidsPerAuction: computeAvgBidsPerAuction(bidsTotal, auctionsWithBids.length),
    reviewsTotal,
    reviewsAvgRating: computeAvgRating(reviews),
  };
}

export interface SellerCommunityStatsResult {
  notificationsTotal: number;
  notificationsReadRate: number;
  bidsTotal: number;
  avgBidsPerAuction: number;
  reviewsTotal: number;
  reviewsAvgRating: number;
}

export async function getSellerCommunityStatsData(
  sellerId: number,
  days = 30,
): Promise<SellerCommunityStatsResult> {
  const cutoff = new Date(Date.now() - days * 86400000);

  const [
    notificationsTotal,
    notifications,
    bidsTotal,
    auctionsWithBids,
    reviewsTotal,
    reviews,
  ] = await Promise.all([
    prisma.notification.count({
      where: { userId: sellerId, createdAt: { gte: cutoff } },
    }),
    prisma.notification.findMany({
      where: { userId: sellerId, createdAt: { gte: cutoff } },
      select: { isRead: true },
    }),
    prisma.auctionBid.count({
      where: {
        auction: { sellerId },
        createdAt: { gte: cutoff },
      },
    }),
    prisma.auctionBid.groupBy({
      by: ['auctionId'],
      where: {
        auction: { sellerId },
        createdAt: { gte: cutoff },
      },
      _count: { _all: true },
    }),
    prisma.review.count({
      where: { sellerId, createdAt: { gte: cutoff } },
    }),
    prisma.review.findMany({
      where: { sellerId, createdAt: { gte: cutoff } },
      select: { rating: true },
    }),
  ]);

  return {
    notificationsTotal,
    notificationsReadRate: computeReadRate(notifications),
    bidsTotal,
    avgBidsPerAuction: computeAvgBidsPerAuction(bidsTotal, auctionsWithBids.length),
    reviewsTotal,
    reviewsAvgRating: computeAvgRating(reviews),
  };
}

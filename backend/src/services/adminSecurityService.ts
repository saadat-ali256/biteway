import { AdminAuditLog } from "../models/AdminAuditLog";
import { AiUsageLog } from "../models/AiUsageLog";
import { ChatReport } from "../models/ChatReport";
import { CommunityReport } from "../models/CommunityReport";
import { Delivery } from "../models/Delivery";
import { Restaurant } from "../models/Restaurant";
import { RiderProfile } from "../models/RiderProfile";
import { SupportTicket } from "../models/SupportTicket";
import { User } from "../models/User";

export async function getAdminAuditAndSecurityOverview(query: {
  entityType?: string;
  action?: string;
  limit?: number;
}) {
  const filter: Record<string, unknown> = {};
  if (query.entityType && query.entityType !== "ALL") filter.entityType = query.entityType;
  if (query.action && query.action !== "ALL") filter.action = query.action;
  const limit = Math.min(100, Math.max(10, Number(query.limit ?? 50)));
  const since24h = new Date(Date.now() - 24 * 60 * 60 * 1000);

  const [
    logs,
    suspendedUsers,
    suspendedRestaurants,
    suspendedRiders,
    pendingChatReports,
    pendingCommunityReports,
    escalatedTickets,
    failedDeliveries24h,
    aiRateLimited24h,
    aiErrors24h
  ] = await Promise.all([
    AdminAuditLog.find(filter).sort({ at: -1 }).limit(limit).lean(),
    User.countDocuments({ status: "SUSPENDED" }),
    Restaurant.countDocuments({ status: "SUSPENDED" }),
    RiderProfile.countDocuments({ status: "SUSPENDED" }),
    ChatReport.countDocuments({ status: "PENDING" }),
    CommunityReport.countDocuments({ status: "PENDING" }),
    SupportTicket.countDocuments({ status: "ESCALATED" }),
    Delivery.countDocuments({ deliveryStatus: "FAILED", updatedAt: { $gte: since24h } }),
    AiUsageLog.countDocuments({ status: "RATE_LIMITED", createdAt: { $gte: since24h } }),
    AiUsageLog.countDocuments({ status: "ERROR", createdAt: { $gte: since24h } })
  ]);

  const adminIds = [...new Set(logs.map((l) => l.administratorId?.toString()).filter(Boolean))];
  const admins = adminIds.length
    ? await User.find({ _id: { $in: adminIds } }).select("_id name email role").lean()
    : [];
  const adminById = new Map(admins.map((a) => [a._id.toString(), a]));

  const alerts: Array<{ id: string; severity: "HIGH" | "MEDIUM" | "INFO"; title: string; count: number; href: string }> = [
    ...(pendingChatReports > 0 ? [{ id: "chat-reports", severity: "HIGH" as const, title: "Pending Live Chat abuse reports", count: pendingChatReports, href: "/admin/support" }] : []),
    ...(pendingCommunityReports > 0 ? [{ id: "community-reports", severity: "HIGH" as const, title: "Pending Community moderation reports", count: pendingCommunityReports, href: "/admin/community" }] : []),
    ...(escalatedTickets > 0 ? [{ id: "escalated-tickets", severity: "HIGH" as const, title: "Escalated support tickets awaiting admin action", count: escalatedTickets, href: "/admin/reviews" }] : []),
    ...(aiRateLimited24h > 0 ? [{ id: "ai-rate-limit", severity: "MEDIUM" as const, title: "AI requests rate-limited (24h)", count: aiRateLimited24h, href: "/admin/settings" }] : []),
    ...(failedDeliveries24h > 0 ? [{ id: "failed-deliveries", severity: "MEDIUM" as const, title: "Failed deliveries in last 24h", count: failedDeliveries24h, href: "/admin/orders" }] : []),
    ...(aiErrors24h > 0 ? [{ id: "ai-errors", severity: "INFO" as const, title: "AI provider fallback/errors (24h)", count: aiErrors24h, href: "/admin/settings" }] : [])
  ];

  return {
    securityAlerts: {
      alerts,
      counters: {
        suspendedUsers,
        suspendedRestaurants,
        suspendedRiders,
        pendingChatReports,
        pendingCommunityReports,
        escalatedTickets,
        failedDeliveries24h,
        aiRateLimited24h,
        aiErrors24h
      }
    },
    auditLogs: logs.map((entry) => {
      const admin = adminById.get(entry.administratorId?.toString() ?? "");
      return {
        id: entry._id.toString(),
        administratorId: entry.administratorId?.toString() ?? "",
        administratorName: admin?.name ?? "Administrator",
        administratorEmail: admin?.email ?? "",
        administratorRole: admin?.role ?? "ADMIN",
        action: entry.action,
        entityType: entry.entityType,
        entityId: entry.entityId,
        reason: entry.reason ?? "",
        at: entry.at
      };
    })
  };
}

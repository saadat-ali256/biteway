import { User } from "../models/User";
import type { ChatChannelType } from "../models/ChatConversation";
import type { UserRole } from "../types/auth";
import { hasPermission } from "../utils/permissions";

export const SUPPORT_CHANNELS = new Set<ChatChannelType>([
  "CUSTOMER_SUPPORT",
  "RESTAURANT_SUPPORT",
  "RIDER_SUPPORT",
  "ADMIN_DIRECT"
]);

export async function isSupportModerator(userId: string, role: string): Promise<boolean> {
  if (role !== "SUPER_ADMIN" && role !== "ADMIN") return false;
  const admin = await User.findById(userId)
    .select("role status emailVerified customPermissions")
    .lean();
  return Boolean(
    admin &&
      admin.role === role &&
      admin.status === "ACTIVE" &&
      admin.emailVerified &&
      hasPermission(admin.role as UserRole, "support.manage", admin.customPermissions ?? undefined)
  );
}

export async function filterSupportChatParticipantIds(
  channelType: ChatChannelType,
  participantIds: string[]
): Promise<string[]> {
  if (!SUPPORT_CHANNELS.has(channelType) || participantIds.length === 0) return participantIds;

  const administrators = await User.find({
    _id: { $in: participantIds },
    role: { $in: ["ADMIN", "SUPER_ADMIN"] }
  })
    .select("_id role status emailVerified customPermissions")
    .lean();
  const blockedIds = new Set(
    administrators
      .filter((admin) =>
        admin.status !== "ACTIVE" ||
        !admin.emailVerified ||
        !hasPermission(admin.role as UserRole, "support.manage", admin.customPermissions ?? undefined)
      )
      .map((admin) => admin._id.toString())
  );
  return participantIds.filter((id) => !blockedIds.has(id));
}

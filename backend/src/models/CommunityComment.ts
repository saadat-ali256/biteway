import { Schema, model } from "mongoose";

export const COMMUNITY_COMMENT_STATUSES = ["VISIBLE", "HIDDEN", "DELETED"] as const;
export type CommunityCommentStatus = typeof COMMUNITY_COMMENT_STATUSES[number];

const communityCommentSchema = new Schema({
  postId: { type: Schema.Types.ObjectId, ref: "CommunityPost", required: true, index: true },
  authorId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
  authorProfileId: { type: Schema.Types.ObjectId, ref: "CommunityProfile", required: true },
  parentCommentId: { type: Schema.Types.ObjectId, ref: "CommunityComment", default: null, index: true },
  replyToCommentId: { type: Schema.Types.ObjectId, ref: "CommunityComment", default: null },
  content: { type: String, required: true, trim: true, minlength: 1, maxlength: 1000 },
  mentions: { type: [String], default: [] },
  status: { type: String, enum: COMMUNITY_COMMENT_STATUSES, default: "VISIBLE", required: true, index: true },
  isEdited: { type: Boolean, default: false },
  editedAt: { type: Date, default: null },
  moderationReason: { type: String, trim: true, maxlength: 500, default: "" },
  moderatedBy: { type: Schema.Types.ObjectId, ref: "User", default: null },
  deletedAt: { type: Date, default: null },
  deletedBy: { type: Schema.Types.ObjectId, ref: "User", default: null },
  repliesCount: { type: Number, default: 0, min: 0 }
}, { timestamps: true });

communityCommentSchema.index({ postId: 1, parentCommentId: 1, status: 1, createdAt: 1 });
communityCommentSchema.index({ authorId: 1, createdAt: -1 });
communityCommentSchema.index({ status: 1, createdAt: -1 });

export const CommunityComment = model("CommunityComment", communityCommentSchema);

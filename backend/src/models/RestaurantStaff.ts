import { Schema, model } from "mongoose";

const restaurantStaffSchema = new Schema({
  restaurantId: { type: Schema.Types.ObjectId, ref: "Restaurant", required: true, index: true },
  name: { type: String, required: true, trim: true, minlength: 2, maxlength: 100 },
  email: { type: String, required: true, lowercase: true, trim: true },
  phone: { type: String, trim: true, maxlength: 25, default: "" },
  staffRole: { type: String, enum: ["MANAGER", "KITCHEN", "CASHIER"], required: true, default: "KITCHEN" },
  isActive: { type: Boolean, default: true }
}, { timestamps: true });

restaurantStaffSchema.index({ restaurantId: 1, email: 1 }, { unique: true });

export const RestaurantStaff = model("RestaurantStaff", restaurantStaffSchema);

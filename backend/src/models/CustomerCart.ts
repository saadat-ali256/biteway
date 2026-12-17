import { Schema, model } from "mongoose";

const customerCartSchema = new Schema({
  customerId: { type: Schema.Types.ObjectId, ref: "User", required: true, unique: true },
  restaurantId: { type: Schema.Types.ObjectId, ref: "Restaurant", default: null },
  items: [{
    _id: false,
    menuItemId: { type: Schema.Types.ObjectId, ref: "MenuItem", required: true },
    quantity: { type: Number, required: true, min: 1, max: 100 }
  }]
}, { timestamps: true });

export const CustomerCart = model("CustomerCart", customerCartSchema);

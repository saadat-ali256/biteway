import express from "express";
import cors from "cors";
import helmet from "helmet";
import { clerkMiddleware } from "@clerk/express";
import { CORS_ORIGINS, isAllowedCorsOrigin, resolveClerkConfig } from "./config/env";
import healthRoutes from "./routes/healthRoutes";
import restaurantRoutes from "./routes/restaurantRoutes";
import authRoutes from "./routes/authRoutes";
import adminRoutes from "./routes/adminRoutes";
import restaurantOwnerRoutes from "./routes/restaurantOwnerRoutes";
import riderRoutes from "./routes/riderRoutes";
import customerOrderRoutes from "./routes/customerOrderRoutes";
import customerAddressRoutes from "./routes/customerAddressRoutes";
import customerPaymentMethodRoutes from "./routes/customerPaymentMethodRoutes";
import customerCartRoutes from "./routes/customerCartRoutes";
import { errorHandler } from "./middleware/errorHandler";
import { notFoundHandler } from "./middleware/notFoundHandler";
import notificationRoutes from "./routes/notificationRoutes";
import siteSettingsRoutes from "./routes/siteSettingsRoutes";
import supportRoutes from "./routes/supportRoutes";
import { TRUST_PROXY_HOPS } from "./config/env";
import { requestLogging } from "./middleware/requestLogging";
import developmentEmailMailboxRoutes from "./routes/developmentEmailMailboxRoutes";
import { isDevelopmentEmailMailboxEnabled } from "./services/developmentEmailMailbox";
import stripeWebhookRoutes from "./routes/stripeWebhookRoutes";
import communityRoutes from "./routes/communityRoutes";
import searchRoutes from "./routes/searchRoutes";
import aiAssistantRoutes from "./routes/aiAssistantRoutes";
import chatRoutes from "./routes/chatRoutes";
import loyaltyRoutes from "./routes/loyaltyRoutes";
import customerDashboardRoutes from "./routes/customerDashboardRoutes";
import locationRoutes from "./routes/locationRoutes";
const app = express();
app.disable("x-powered-by");
app.set("trust proxy", TRUST_PROXY_HOPS);
const clerkConfig = resolveClerkConfig();
if (clerkConfig.enabled) {
  app.use(clerkMiddleware({
    secretKey: clerkConfig.secretKey,
    publishableKey: clerkConfig.publishableKey,
    authorizedParties: CORS_ORIGINS
  }));
}
app.use(requestLogging);
app.use(helmet({
  crossOriginResourcePolicy: { policy: "same-site" },
  strictTransportSecurity: process.env.NODE_ENV === "production"
    ? { maxAge: 31_536_000 }
    : false
}));
app.use(cors({
  origin: (origin, callback) => callback(null, isAllowedCorsOrigin(origin)),
  credentials: true
}));
app.use("/api/payments/stripe/webhook", express.raw({ type: "application/json" }), stripeWebhookRoutes);
app.use("/api/admin/site/homepage-ad-video", express.json({ limit: "42mb" }));
app.use(express.json({ limit: "25mb" }));
app.use("/api/health", healthRoutes);
app.use("/api/locations", locationRoutes);
app.use("/api/restaurants", restaurantRoutes);
app.use("/api/site-settings", siteSettingsRoutes);
app.use("/api/auth", authRoutes);
app.use("/api/admin", adminRoutes);
app.use("/api/restaurant-owner", restaurantOwnerRoutes);
app.use("/api/rider", riderRoutes);
app.use("/api/orders", customerOrderRoutes);
app.use("/api/customer/addresses", customerAddressRoutes);
app.use("/api/customer/payment-methods", customerPaymentMethodRoutes);
app.use("/api/customer/cart", customerCartRoutes);
app.use("/api/notifications", notificationRoutes);
app.use("/api/support", supportRoutes);
app.use("/api/community", communityRoutes);
app.use("/api/search", searchRoutes);
app.use("/api/assistant", aiAssistantRoutes);
app.use("/api/chat", chatRoutes);
app.use("/api/customer/loyalty", loyaltyRoutes);
app.use("/api/customer/dashboard", customerDashboardRoutes);
if (isDevelopmentEmailMailboxEnabled()) {
  app.use("/api/dev/mailbox", developmentEmailMailboxRoutes);
}
app.use("/api", notFoundHandler);
app.use(errorHandler);
export default app;

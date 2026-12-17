import { Router } from "express";
import { createHash } from "node:crypto";
import rateLimit from "express-rate-limit";
import { authenticate } from "../middleware/authenticate";
import { requireCsrfToken } from "../middleware/requireCsrfToken";
import { mutationLimiter } from "../middleware/rateLimiters";
import {
  getMe,
  updateMyProfile,
  issueCsrfToken,
  loginUser,
  logout,
  registerUser,
  requestPasswordResetCode,
  resetPasswordWithCode,
  resendEmailCode,
  getRbacContext,
  linkClerkAccount,
  registerRestaurantOwnerUser,
  verifyRestaurantOwnerEmailCode,
  registerRiderUser,
  verifyRiderEmailCode,
  verifyEmailCode
} from "../controllers/authController";

const router = Router();

function rateLimited(message: string) {
  return rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 5,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    message: {
      success: false,
      message,
      data: null,
      error: { code: "RATE_LIMITED" }
    }
  });
}

const registrationRateLimit = rateLimited("Too many registration attempts. Please try again later.");
const otpRequestRateLimit = rateLimited("Too many code requests. Please try again later.");
const verificationAttemptRateLimit = rateLimited("Too many verification attempts. Please try again later.");
const resetAttemptRateLimit = rateLimited("Too many password reset attempts. Please try again later.");
const loginRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 60,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: {
    success: false,
    message: "Too many sign-in attempts. Please try again later.",
    data: null,
    error: { code: "RATE_LIMITED" }
  }
});
const loginAccountRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  keyGenerator: (req) => {
    const body = req.body as Record<string, unknown> | undefined;
    const rawIdentifier = typeof body?.emailOrPhone === "string"
      ? body.emailOrPhone
      : typeof body?.email === "string"
        ? body.email
        : "";
    const identifier = rawIdentifier.includes("@")
      ? rawIdentifier.trim().toLowerCase()
      : rawIdentifier.replace(/\D/g, "").replace(/^00/, "").slice(-10);
    return createHash("sha256").update(identifier).digest("hex");
  },
  message: {
    success: false,
    message: "Too many sign-in attempts. Please try again later.",
    data: null,
    error: { code: "RATE_LIMITED" }
  }
});
const linkClerkRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: {
    success: false,
    message: "Too many sign-in attempts. Please try again later.",
    data: null,
    error: { code: "RATE_LIMITED" }
  }
});

router.use((_req, res, next) => {
  res.setHeader("Cache-Control", "no-store");
  next();
});

router.get("/csrf", issueCsrfToken);
router.post("/register", registrationRateLimit, requireCsrfToken, registerUser);
router.post("/restaurant-owner/register", registrationRateLimit, requireCsrfToken, registerRestaurantOwnerUser);
router.post("/rider/register", registrationRateLimit, requireCsrfToken, registerRiderUser);
router.post("/verify-email", verificationAttemptRateLimit, requireCsrfToken, verifyEmailCode);
router.post("/restaurant-owner/verify-email", verificationAttemptRateLimit, requireCsrfToken, verifyRestaurantOwnerEmailCode);
router.post("/rider/verify-email", verificationAttemptRateLimit, requireCsrfToken, verifyRiderEmailCode);
router.post("/resend-otp", otpRequestRateLimit, requireCsrfToken, resendEmailCode);
router.post("/login", loginRateLimit, loginAccountRateLimit, requireCsrfToken, loginUser);
router.post("/forgot-password", otpRequestRateLimit, requireCsrfToken, requestPasswordResetCode);
router.post("/reset-password", resetAttemptRateLimit, requireCsrfToken, resetPasswordWithCode);
router.get("/me", authenticate, getMe);
router.patch("/me/profile", authenticate, mutationLimiter, requireCsrfToken, updateMyProfile);
router.get("/rbac", authenticate, getRbacContext);
router.post("/link-clerk", linkClerkRateLimit, authenticate, requireCsrfToken, linkClerkAccount);
router.post("/logout", authenticate, requireCsrfToken, logout);

export default router;

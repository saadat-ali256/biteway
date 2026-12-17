import rateLimit from "express-rate-limit";

function rateLimitEnvelope(message: string) {
  return {
    success: false,
    message,
    data: null,
    error: { code: "RATE_LIMITED" }
  };
}

export const publicSearchLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 60,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: rateLimitEnvelope("Too many search requests. Please pause briefly and try again.")
});

export const aiEndpointLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 20,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: rateLimitEnvelope("AI request rate limit reached. Please wait a moment before trying again.")
});

export const uploadLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 40,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: rateLimitEnvelope("Too many upload requests. Please try again later.")
});

export const mutationLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 60,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: rateLimitEnvelope("Too many write requests. Please slow down.")
});

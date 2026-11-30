import rateLimit from 'express-rate-limit';

export function createChatRateLimiter({ windowMs = 60000, max = 60 } = {}) {
  return rateLimit({
    windowMs,
    max,
    standardHeaders: true,
    legacyHeaders: false,
    handler(req, res) {
      res.status(429).json({
        success: false,
        error: {
          code: 'RATE_LIMIT_EXCEEDED',
          category: 'rate_limit',
          message: 'Too many requests. Please slow down and try again shortly.'
        },
        requestId: req.requestId || null
      });
    }
  });
}

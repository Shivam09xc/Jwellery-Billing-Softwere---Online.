/**
 * In-memory sliding/fixed-window rate limiter for Express endpoints.
 * Protects admin login and license activation against brute-force guessing.
 */
export function createRateLimiter({
  windowMs = 10 * 60 * 1000,
  maxAttempts = 15,
  message = 'Too many requests. Please try again later.'
} = {}) {
  const buckets = new Map();

  function check(key, now = Date.now()) {
    const normalizedKey = String(key || 'unknown');
    const existing = buckets.get(normalizedKey);
    if (!existing || now >= existing.resetAt) {
      const next = { count: 1, resetAt: now + windowMs };
      buckets.set(normalizedKey, next);
      return { allowed: true, remaining: Math.max(0, maxAttempts - 1), retryAfterSec: 0 };
    }
    if (existing.count >= maxAttempts) {
      const retryAfterSec = Math.max(1, Math.ceil((existing.resetAt - now) / 1000));
      return { allowed: false, remaining: 0, retryAfterSec };
    }
    existing.count += 1;
    return {
      allowed: true,
      remaining: Math.max(0, maxAttempts - existing.count),
      retryAfterSec: 0
    };
  }

  function middleware(req, res, next) {
    const ip =
      String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() ||
      req.socket?.remoteAddress ||
      'unknown';
    const result = check(`${ip}:${req.path}`);
    if (!result.allowed) {
      res.setHeader('Retry-After', String(result.retryAfterSec));
      res.status(429).json({ ok: false, error: message });
      return;
    }
    next();
  }

  return { check, middleware };
}

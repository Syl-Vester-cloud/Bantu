import { env } from '../config/env.js';

const unsafeMethods = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
export function sameOriginGuard(req, res, next) {
  if (
  req.path === '/api/v1/webhooks/lenco' ||
  req.path === '/api/v1/webhooks/lipila'
) {
  return next();
}
  if (!unsafeMethods.has(req.method)) return next();
  const origin = req.get('origin');
  if (!origin || origin !== env.WEB_ORIGIN) {
    return res.status(403).json({ error: { code: 'ORIGIN_NOT_ALLOWED', message: 'Request origin is not allowed.' } });
  }
  next();
}

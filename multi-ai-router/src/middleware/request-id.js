import crypto from 'node:crypto';

const SAFE_REQUEST_ID_RE = /^[A-Za-z0-9\-_.]{6,64}$/;

export function requestIdMiddleware(req, res, next) {
  const incoming = req.headers['x-request-id'];
  const requestId =
    typeof incoming === 'string' && SAFE_REQUEST_ID_RE.test(incoming.trim())
      ? incoming.trim()
      : crypto.randomUUID();

  req.requestId = requestId;
  res.setHeader('X-Request-Id', requestId);
  next();
}

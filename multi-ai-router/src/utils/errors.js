const FALLBACK_STATUS_CODES = new Set([408, 429, 500, 502, 503, 504]);
const NON_FALLBACK_STATUS_CODES = new Set([400, 401, 403, 404, 422]);

const TEMPORARY_NETWORK_CODES = new Set([
  'ECONNRESET',
  'ECONNREFUSED',
  'ETIMEDOUT',
  'EAI_AGAIN',
  'ENOTFOUND',
  'ENETUNREACH',
  'EHOSTUNREACH',
  'EPIPE',
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_HEADERS_TIMEOUT',
  'UND_ERR_SOCKET',
  'ABORT_ERR'
]);

export class AppError extends Error {
  constructor(message, { statusCode = 500, code = 'INTERNAL_ERROR', category = 'internal_error', details = undefined } = {}) {
    super(message);
    this.name = this.constructor.name;
    this.statusCode = statusCode;
    this.code = code;
    this.category = category;
    this.details = details;
  }
}

export class ValidationError extends AppError {
  constructor(message, details = undefined) {
    super(message, { statusCode: 400, code: 'VALIDATION_ERROR', category: 'invalid_input', details });
  }
}

export class ConfigurationError extends AppError {
  constructor(message) {
    super(message, { statusCode: 500, code: 'CONFIGURATION_ERROR', category: 'invalid_configuration' });
  }
}

export class ProviderError extends AppError {
  constructor(
    message,
    {
      provider,
      statusCode = 502,
      category = 'provider_error',
      fallbackable = true,
      retryable = true,
      code = 'PROVIDER_ERROR'
    } = {}
  ) {
    super(message, { statusCode, code, category });
    this.provider = provider;
    this.fallbackable = fallbackable;
    this.retryable = retryable;
  }
}

export class AllProvidersFailedError extends AppError {
  constructor(message, attempts = []) {
    super(message, { statusCode: 503, code: 'ALL_PROVIDERS_FAILED', category: 'providers_exhausted', details: attempts });
    this.attempts = attempts;
  }
}

/**
 * Extract HTTP status from SDK-specific error objects cleanly without leaking raw responses or keys.
 */
export function extractStatusCode(err) {
  if (!err || typeof err !== 'object') return undefined;
  const raw = err.statusCode ?? err.status ?? err.response?.status ?? err.error?.code;
  const num = Number(raw);
  return Number.isInteger(num) && num >= 100 && num <= 599 ? num : undefined;
}

export function extractErrorCode(err) {
  if (!err || typeof err !== 'object') return '';
  return String(
    err.code ||
      err.cause?.code ||
      err.error?.type ||
      err.body?.error?.code ||
      err.statusText ||
      ''
  ).trim();
}

/**
 * Normalize an arbitrary SDK, fetch, timeout, or network error into a structured ProviderError.
 */
export function normalizeProviderError(provider, err) {
  if (err instanceof ProviderError) return err;

  const statusCode = extractStatusCode(err);
  const netCode = extractErrorCode(err);
  const msg = String(err?.message || 'Provider request failed');
  const lower = msg.toLowerCase();

  if (
    err?.name === 'AbortError' ||
    err?.name === 'TimeoutError' ||
    err?.name === 'SarvamAITimeoutError' ||
    err?.category === 'timeout' ||
    statusCode === 408 ||
    netCode === 'ETIMEDOUT' ||
    lower.includes('timed out') ||
    lower.includes('timeout') ||
    lower.includes('aborted')
  ) {
    return new ProviderError(`${provider} request timed out`, {
      provider,
      statusCode: 408,
      category: 'timeout',
      fallbackable: true,
      retryable: true,
      code: 'PROVIDER_TIMEOUT'
    });
  }

  if (NON_FALLBACK_STATUS_CODES.has(statusCode)) {
    const category =
      statusCode === 401
        ? 'authentication_failed'
        : statusCode === 403
          ? 'permission_denied'
          : statusCode === 404
            ? 'unsupported_model'
            : 'invalid_request';
    return new ProviderError(`${provider} rejected request (${statusCode}): ${sanitizeProviderMessage(msg)}`, {
      provider,
      statusCode,
      category,
      fallbackable: false,
      retryable: false,
      code: `PROVIDER_HTTP_${statusCode}`
    });
  }

  if (FALLBACK_STATUS_CODES.has(statusCode)) {
    const category =
      statusCode === 429
        ? 'rate_limit'
        : statusCode === 503
          ? 'service_unavailable'
          : statusCode === 504
            ? 'gateway_timeout'
            : statusCode === 502
              ? 'bad_gateway'
              : 'internal_server_error';
    return new ProviderError(`${provider} temporary failure (${statusCode})`, {
      provider,
      statusCode,
      category,
      fallbackable: true,
      retryable: statusCode !== 429,
      code: `PROVIDER_HTTP_${statusCode}`
    });
  }

  if (
    TEMPORARY_NETWORK_CODES.has(netCode) ||
    lower.includes('fetch failed') ||
    lower.includes('econnreset') ||
    lower.includes('enotfound') ||
    lower.includes('eai_again') ||
    lower.includes('socket hang up') ||
    lower.includes('network')
  ) {
    return new ProviderError(`${provider} network error (${netCode || 'network_failure'})`, {
      provider,
      statusCode: 503,
      category: 'network_error',
      fallbackable: true,
      retryable: true,
      code: netCode || 'NETWORK_ERROR'
    });
  }

  if (
    lower.includes('invalid api key') ||
    lower.includes('api key not valid') ||
    lower.includes('unauthenticated') ||
    lower.includes('permission denied')
  ) {
    return new ProviderError(`${provider} authentication or permission error`, {
      provider,
      statusCode: 401,
      category: 'authentication_failed',
      fallbackable: false,
      retryable: false,
      code: 'AUTHENTICATION_FAILED'
    });
  }

  if (lower.includes('model not found') || lower.includes('unsupported model') || lower.includes('does not exist')) {
    return new ProviderError(`${provider} unsupported or unavailable model`, {
      provider,
      statusCode: 400,
      category: 'unsupported_model',
      fallbackable: false,
      retryable: false,
      code: 'UNSUPPORTED_MODEL'
    });
  }

  if (lower.includes('overload') || lower.includes('resource_exhausted') || lower.includes('rate limit') || lower.includes('capacity')) {
    return new ProviderError(`${provider} temporary overload`, {
      provider,
      statusCode: 503,
      category: 'temporary_overload',
      fallbackable: true,
      retryable: true,
      code: 'TEMPORARY_OVERLOAD'
    });
  }

  // Unknown unexpected internal provider crash -> allow fallback so the router stays resilient
  return new ProviderError(`${provider} unavailable: ${sanitizeProviderMessage(msg)}`, {
    provider,
    statusCode: statusCode || 502,
    category: 'provider_failure',
    fallbackable: true,
    retryable: false,
    code: 'PROVIDER_FAILURE'
  });
}

function sanitizeProviderMessage(msg) {
  return String(msg || '')
    .replace(/AIza[0-9A-Za-z\-_]{10,}/g, '[REDACTED]')
    .replace(/AQ\.[0-9A-Za-z\-_.]{10,}/g, '[REDACTED]')
    .replace(/gsk_[0-9A-Za-z]{10,}/g, '[REDACTED]')
    .replace(/sk_[0-9A-Za-z_]{10,}/g, '[REDACTED]')
    .slice(0, 240);
}

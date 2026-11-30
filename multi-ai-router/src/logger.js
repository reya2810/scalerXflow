import pino from 'pino';

const SECRET_PATTERNS = [
  /AIza[0-9A-Za-z\-_]{20,}/g,
  /AQ\.[0-9A-Za-z\-_.]{20,}/g,
  /gsk_[0-9A-Za-z]{20,}/g,
  /sk_[0-9A-Za-z_]{16,}/g
];

export function redactSecretValues(input, extraSecrets = []) {
  if (typeof input !== 'string') return input;
  let out = input;
  for (const secret of extraSecrets) {
    if (secret && secret.length >= 6) {
      out = out.split(secret).join('[REDACTED]');
    }
  }
  for (const pat of SECRET_PATTERNS) {
    out = out.replace(pat, '[REDACTED]');
  }
  return out;
}

export function createLogger({ level = 'info', destination = undefined, secrets = [] } = {}) {
  const baseLogger = pino(
    {
      level,
      redact: {
        paths: [
          'apiKey',
          'api_key',
          'apiSubscriptionKey',
          'GEMINI_API_KEY',
          'GROQ_API_KEY',
          'SARVAM_API_KEY',
          'prompt',
          'systemInstruction',
          'messages',
          'req.headers.authorization',
          'req.headers["api-subscription-key"]',
          '*.apiKey',
          '*.apiSubscriptionKey'
        ],
        censor: '[REDACTED]'
      },
      serializers: {
        err(err) {
          if (!err) return err;
          return {
            type: err.name || 'Error',
            message: redactSecretValues(err.message || 'Unknown error', secrets),
            statusCode: err.statusCode,
            category: err.category,
            provider: err.provider
          };
        }
      },
      formatters: {
        level(label) {
          return { level: label };
        }
      }
    },
    destination
  );

  return baseLogger;
}

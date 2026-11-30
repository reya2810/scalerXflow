import { redactSecretValues } from '../logger.js';
import { AppError } from '../utils/errors.js';

export function createErrorHandler({ logger, isProduction = false, secrets = [] } = {}) {
  return function errorHandler(err, req, res, _next) {
    const requestId = req.requestId || err?.requestId || null;

    // Handle malformed or oversized Express JSON body cleanly
    if (err?.type === 'entity.parse.failed') {
      logger?.warn({ requestId, errorCategory: 'invalid_json', event: 'request_error' }, 'Malformed JSON request body');
      return res.status(400).json({
        success: false,
        error: {
          code: 'INVALID_JSON',
          category: 'invalid_input',
          message: 'Malformed JSON request body.'
        },
        requestId
      });
    }

    if (err?.type === 'entity.too.large') {
      logger?.warn({ requestId, errorCategory: 'payload_too_large', event: 'request_error' }, 'Payload exceeded size limit');
      return res.status(413).json({
        success: false,
        error: {
          code: 'PAYLOAD_TOO_LARGE',
          category: 'invalid_input',
          message: 'Request payload exceeds maximum allowed size.'
        },
        requestId
      });
    }

    const statusCode = err instanceof AppError ? err.statusCode : 500;
    const code = err instanceof AppError ? err.code : 'INTERNAL_ERROR';
    const category = err instanceof AppError ? err.category : 'internal_error';
    const safeMessage = redactSecretValues(
      isProduction && statusCode >= 500 && !(err instanceof AppError)
        ? 'An internal server error occurred.'
        : err?.message || 'Request failed.',
      secrets
    );

    logger?.error(
      {
        requestId,
        statusCode,
        errorCategory: category,
        code,
        err,
        event: 'http_error'
      },
      'Request failed'
    );

    const payload = {
      success: false,
      error: {
        code,
        category,
        message: safeMessage
      },
      requestId
    };

    if (err instanceof AppError && err.details !== undefined) {
      payload.error.details = err.details;
    }

    if (!isProduction && statusCode >= 500 && !(err instanceof AppError) && err?.stack) {
      payload.error.debugNote = 'Check server logs using requestId';
    }

    return res.status(statusCode).json(payload);
  };
}

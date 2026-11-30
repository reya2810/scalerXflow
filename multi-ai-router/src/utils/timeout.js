import { ProviderError } from './errors.js';

/**
 * Execute an async task with a hard timeout and AbortSignal cancellation.
 */
export async function withTimeout(taskFn, timeoutMs, { provider = 'provider', parentSignal = undefined } = {}) {
  const controller = new AbortController();
  let timedOut = false;

  const onParentAbort = () => {
    controller.abort(parentSignal?.reason || new Error('Parent request aborted'));
  };

  if (parentSignal) {
    if (parentSignal.aborted) {
      onParentAbort();
    } else {
      parentSignal.addEventListener('abort', onParentAbort, { once: true });
    }
  }

  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort(new Error(`${provider} timed out after ${timeoutMs}ms`));
  }, timeoutMs);

  let rejectTimer;
  const timeoutPromise = new Promise((_, reject) => {
    rejectTimer = setTimeout(() => {
      timedOut = true;
      reject(
        new ProviderError(`${provider} request timed out after ${timeoutMs}ms`, {
          provider,
          statusCode: 408,
          category: 'timeout',
          fallbackable: true,
          retryable: true,
          code: 'PROVIDER_TIMEOUT'
        })
      );
    }, timeoutMs + 5);
  });

  try {
    return await Promise.race([
      Promise.resolve().then(() => taskFn({ signal: controller.signal })),
      timeoutPromise
    ]);
  } catch (err) {
    if (timedOut) {
      throw new ProviderError(`${provider} request timed out after ${timeoutMs}ms`, {
        provider,
        statusCode: 408,
        category: 'timeout',
        fallbackable: true,
        retryable: true,
        code: 'PROVIDER_TIMEOUT'
      });
    }
    throw err;
  } finally {
    clearTimeout(timer);
    clearTimeout(rejectTimer);
    if (parentSignal) {
      parentSignal.removeEventListener('abort', onParentAbort);
    }
  }
}

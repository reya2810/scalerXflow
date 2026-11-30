/**
 * Run an async function with bounded retries for explicitly temporary/retryable failures.
 * Avoids retry storms: defaults to 0 retries unless PROVIDER_RETRY_COUNT > 0.
 */
export async function withRetry(fn, { maxRetries = 0, baseDelayMs = 150, shouldRetry = () => false } = {}) {
  let attempt = 0;
  let lastError;

  while (attempt <= maxRetries) {
    try {
      return await fn(attempt);
    } catch (err) {
      lastError = err;
      if (attempt >= maxRetries || !shouldRetry(err)) {
        throw err;
      }
      const jitter = Math.floor(Math.random() * 50);
      const delay = baseDelayMs * Math.pow(2, attempt) + jitter;
      await new Promise((resolve) => setTimeout(resolve, delay));
      attempt += 1;
    }
  }

  throw lastError;
}

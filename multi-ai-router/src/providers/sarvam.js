import { SarvamAIClient } from 'sarvamai';
import { ConfigurationError, normalizeProviderError, ProviderError } from '../utils/errors.js';

/**
 * Sarvam AI Chat Provider using the official `sarvamai` SDK (`client.chat.completions`)
 * authenticated via `api-subscription-key` (`apiSubscriptionKey`).
 *
 * Capabilities & documented constraints (`/v1/chat/completions`):
 * - Supported official chat model IDs in SDK v1.1+: `sarvam-105b`, `sarvam-105b-conversations`.
 * - Supports `messages` (`system`, `user`, `assistant`), `temperature`, and `max_tokens`.
 * - Does not use `maxOutputTokens` natively; maps it to `max_tokens`.
 * - Only `n = 1` choice is supported; internal SDK retries disabled (`maxRetries: 0`).
 */
export function createSarvamProvider({ apiKey, model = 'sarvam-105b', timeoutMs = 30000, client = null } = {}) {
  const configured = Boolean(apiKey && String(apiKey).trim());
  let sdkClient = client;

  function getClient() {
    if (!configured) {
      throw new ConfigurationError('Sarvam API key is not configured.');
    }
    if (!sdkClient) {
      sdkClient = new SarvamAIClient({
        apiSubscriptionKey: String(apiKey).trim(),
        timeoutInSeconds: Math.max(1, Math.ceil(timeoutMs / 1000)),
        maxRetries: 0
      });
    }
    return sdkClient;
  }

  async function generate({ prompt, history = [], systemInstruction, temperature, maxOutputTokens, signal } = {}) {
    const sarvam = getClient();
    const messages = [];
    if (systemInstruction) {
      messages.push({ role: 'system', content: systemInstruction });
    }
    if (Array.isArray(history)) {
      for (const turn of history) {
        if (turn?.content) {
          messages.push({ role: turn.role === 'assistant' ? 'assistant' : 'user', content: String(turn.content) });
        }
      }
    }
    messages.push({ role: 'user', content: prompt });

    const requestBody = {
      model,
      messages
    };
    if (temperature !== undefined) requestBody.temperature = temperature;
    if (maxOutputTokens !== undefined) requestBody.max_tokens = maxOutputTokens;

    try {
      const response = await sarvam.chat.completions(requestBody, {
        abortSignal: signal,
        timeoutInSeconds: Math.max(1, Math.ceil(timeoutMs / 1000)),
        maxRetries: 0
      });

      const text = response?.choices?.[0]?.message?.content || '';
      if (!String(text).trim()) {
        throw new ProviderError('sarvam returned an empty response', {
          provider: 'sarvam',
          statusCode: 502,
          category: 'empty_response',
          fallbackable: true,
          retryable: false,
          code: 'EMPTY_RESPONSE'
        });
      }

      return {
        provider: 'sarvam',
        model: response?.model || model,
        text: String(text).trim(),
        usage: {
          promptTokens: response?.usage?.prompt_tokens ?? null,
          completionTokens: response?.usage?.completion_tokens ?? null,
          totalTokens: response?.usage?.total_tokens ?? null
        }
      };
    } catch (err) {
      throw normalizeProviderError('sarvam', err);
    }
  }

  async function* generateStream({ prompt, history = [], systemInstruction, temperature, maxOutputTokens, signal } = {}) {
    const sarvam = getClient();
    const messages = [];
    if (systemInstruction) {
      messages.push({ role: 'system', content: systemInstruction });
    }
    if (Array.isArray(history)) {
      for (const turn of history) {
        if (turn?.content) {
          messages.push({ role: turn.role === 'assistant' ? 'assistant' : 'user', content: String(turn.content) });
        }
      }
    }
    messages.push({ role: 'user', content: prompt });

    const requestBody = {
      model,
      messages,
      stream: true
    };
    if (temperature !== undefined) requestBody.temperature = temperature;
    if (maxOutputTokens !== undefined) requestBody.max_tokens = maxOutputTokens;

    try {
      const stream = await sarvam.chat.completions(requestBody, {
        abortSignal: signal,
        timeoutInSeconds: Math.max(1, Math.ceil(timeoutMs / 1000)),
        maxRetries: 0
      });

      let emittedAny = false;
      for await (const chunk of stream) {
        if (signal?.aborted) {
          const abortErr = new Error('Stream aborted');
          abortErr.name = 'AbortError';
          throw abortErr;
        }
        const delta = chunk?.choices?.[0]?.delta?.content || '';
        if (delta) {
          emittedAny = true;
          yield {
            provider: 'sarvam',
            model: chunk?.model || model,
            text: delta
          };
        }
      }

      if (!emittedAny) {
        throw new ProviderError('sarvam returned an empty response', {
          provider: 'sarvam',
          statusCode: 502,
          category: 'empty_response',
          fallbackable: true,
          retryable: false,
          code: 'EMPTY_RESPONSE'
        });
      }
    } catch (err) {
      throw normalizeProviderError('sarvam', err);
    }
  }

  return {
    name: 'sarvam',
    configured,
    model,
    generate,
    generateStream
  };
}

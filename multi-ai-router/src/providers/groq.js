import Groq from 'groq-sdk';
import { ConfigurationError, normalizeProviderError, ProviderError } from '../utils/errors.js';

export function createGroqProvider({ apiKey, model = 'llama-3.3-70b-versatile', timeoutMs = 30000, client = null } = {}) {
  const configured = Boolean(apiKey && String(apiKey).trim());
  let sdkClient = client;

  function getClient() {
    if (!configured) {
      throw new ConfigurationError('Groq API key is not configured.');
    }
    if (!sdkClient) {
      sdkClient = new Groq({
        apiKey: String(apiKey).trim(),
        timeout: timeoutMs,
        maxRetries: 0
      });
    }
    return sdkClient;
  }

  async function generate({ prompt, history = [], systemInstruction, temperature, maxOutputTokens, signal } = {}) {
    const groq = getClient();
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

    const body = {
      model,
      messages
    };
    if (temperature !== undefined) body.temperature = temperature;
    if (maxOutputTokens !== undefined) body.max_tokens = maxOutputTokens;

    try {
      const completion = await groq.chat.completions.create(body, {
        signal,
        timeout: timeoutMs
      });

      const text = completion?.choices?.[0]?.message?.content || '';
      if (!String(text).trim()) {
        throw new ProviderError('groq returned an empty response', {
          provider: 'groq',
          statusCode: 502,
          category: 'empty_response',
          fallbackable: true,
          retryable: false,
          code: 'EMPTY_RESPONSE'
        });
      }

      return {
        provider: 'groq',
        model: completion?.model || model,
        text: String(text).trim(),
        usage: {
          promptTokens: completion?.usage?.prompt_tokens ?? null,
          completionTokens: completion?.usage?.completion_tokens ?? null,
          totalTokens: completion?.usage?.total_tokens ?? null
        }
      };
    } catch (err) {
      throw normalizeProviderError('groq', err);
    }
  }

  async function* generateStream({ prompt, history = [], systemInstruction, temperature, maxOutputTokens, signal } = {}) {
    const groq = getClient();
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

    const body = {
      model,
      messages,
      stream: true
    };
    if (temperature !== undefined) body.temperature = temperature;
    if (maxOutputTokens !== undefined) body.max_tokens = maxOutputTokens;

    try {
      const stream = await groq.chat.completions.create(body, {
        signal,
        timeout: timeoutMs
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
            provider: 'groq',
            model: chunk?.model || model,
            text: delta
          };
        }
      }

      if (!emittedAny) {
        throw new ProviderError('groq returned an empty response', {
          provider: 'groq',
          statusCode: 502,
          category: 'empty_response',
          fallbackable: true,
          retryable: false,
          code: 'EMPTY_RESPONSE'
        });
      }
    } catch (err) {
      throw normalizeProviderError('groq', err);
    }
  }

  return {
    name: 'groq',
    configured,
    model,
    generate,
    generateStream
  };
}

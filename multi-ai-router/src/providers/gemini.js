import { GoogleGenAI } from '@google/genai';
import { ConfigurationError, normalizeProviderError, ProviderError } from '../utils/errors.js';

export function createGeminiProvider({ apiKey, model = 'gemini-2.5-flash', timeoutMs = 30000, client = null } = {}) {
  const configured = Boolean(apiKey && String(apiKey).trim());
  let sdkClient = client;

  function getClient() {
    if (!configured) {
      throw new ConfigurationError('Gemini API key is not configured.');
    }
    if (!sdkClient) {
      sdkClient = new GoogleGenAI({
        apiKey: String(apiKey).trim(),
        httpOptions: {
          timeout: timeoutMs,
          // Disable internal multi-attempt SDK retries so router controls fallback latency deterministically
          retryOptions: { attempts: 1 }
        }
      });
    }
    return sdkClient;
  }

  async function generate({ prompt, history = [], systemInstruction, temperature, maxOutputTokens, signal } = {}) {
    const ai = getClient();
    const config = {
      abortSignal: signal
    };
    if (systemInstruction) config.systemInstruction = systemInstruction;
    if (temperature !== undefined) config.temperature = temperature;
    if (maxOutputTokens !== undefined) config.maxOutputTokens = maxOutputTokens;

    const contents =
      Array.isArray(history) && history.length > 0
        ? [
            ...history.map((turn) => ({
              role: turn.role === 'assistant' ? 'model' : 'user',
              parts: [{ text: String(turn.content || '') }]
            })),
            { role: 'user', parts: [{ text: String(prompt || '') }] }
          ]
        : prompt;

    try {
      const response = await ai.models.generateContent({
        model,
        contents,
        config
      });

      const text = typeof response?.text === 'string'
        ? response.text
        : response?.candidates?.[0]?.content?.parts?.map((p) => p?.text || '').join('') || '';

      if (!text.trim()) {
        throw new ProviderError('gemini returned an empty response', {
          provider: 'gemini',
          statusCode: 502,
          category: 'empty_response',
          fallbackable: true,
          retryable: false,
          code: 'EMPTY_RESPONSE'
        });
      }

      return {
        provider: 'gemini',
        model,
        text: text.trim(),
        usage: {
          promptTokens: response?.usageMetadata?.promptTokenCount ?? null,
          completionTokens: response?.usageMetadata?.candidatesTokenCount ?? null,
          totalTokens: response?.usageMetadata?.totalTokenCount ?? null
        }
      };
    } catch (err) {
      throw normalizeProviderError('gemini', err);
    }
  }

  async function* generateStream({ prompt, history = [], systemInstruction, temperature, maxOutputTokens, signal } = {}) {
    const ai = getClient();
    const config = {
      abortSignal: signal
    };
    if (systemInstruction) config.systemInstruction = systemInstruction;
    if (temperature !== undefined) config.temperature = temperature;
    if (maxOutputTokens !== undefined) config.maxOutputTokens = maxOutputTokens;

    const contents =
      Array.isArray(history) && history.length > 0
        ? [
            ...history.map((turn) => ({
              role: turn.role === 'assistant' ? 'model' : 'user',
              parts: [{ text: String(turn.content || '') }]
            })),
            { role: 'user', parts: [{ text: String(prompt || '') }] }
          ]
        : prompt;

    try {
      const stream = await ai.models.generateContentStream({
        model,
        contents,
        config
      });

      let emittedAny = false;
      for await (const chunk of stream) {
        if (signal?.aborted) {
          const abortErr = new Error('Stream aborted');
          abortErr.name = 'AbortError';
          throw abortErr;
        }
        const delta =
          typeof chunk?.text === 'string'
            ? chunk.text
            : chunk?.candidates?.[0]?.content?.parts?.map((p) => p?.text || '').join('') || '';
        if (delta) {
          emittedAny = true;
          yield {
            provider: 'gemini',
            model,
            text: delta
          };
        }
      }

      if (!emittedAny) {
        throw new ProviderError('gemini returned an empty response', {
          provider: 'gemini',
          statusCode: 502,
          category: 'empty_response',
          fallbackable: true,
          retryable: false,
          code: 'EMPTY_RESPONSE'
        });
      }
    } catch (err) {
      throw normalizeProviderError('gemini', err);
    }
  }

  return {
    name: 'gemini',
    configured,
    model,
    generate,
    generateStream
  };
}

import { describe, expect, it, vi } from 'vitest';
import { createGeminiProvider } from '../src/providers/gemini.js';
import { createGroqProvider } from '../src/providers/groq.js';
import { createSarvamProvider } from '../src/providers/sarvam.js';
import { ConfigurationError, ProviderError } from '../src/utils/errors.js';

describe('Provider Adapters', () => {
  it('normalizes Gemini response and forwards systemInstruction, temperature, maxOutputTokens, and signal', async () => {
    const generateContent = vi.fn().mockResolvedValue({
      text: 'Gemini answer',
      usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5, totalTokenCount: 15 }
    });
    const provider = createGeminiProvider({
      apiKey: 'fake-gemini-key',
      model: 'gemini-2.5-flash',
      client: { models: { generateContent } }
    });

    const controller = new AbortController();
    const res = await provider.generate({
      prompt: 'Explain AI',
      systemInstruction: 'Be concise',
      temperature: 0.4,
      maxOutputTokens: 256,
      signal: controller.signal
    });

    expect(generateContent).toHaveBeenCalledWith({
      model: 'gemini-2.5-flash',
      contents: 'Explain AI',
      config: {
        systemInstruction: 'Be concise',
        temperature: 0.4,
        maxOutputTokens: 256,
        abortSignal: controller.signal
      }
    });
    expect(res).toEqual({
      provider: 'gemini',
      model: 'gemini-2.5-flash',
      text: 'Gemini answer',
      usage: { promptTokens: 10, completionTokens: 5, totalTokens: 15 }
    });
  });

  it('normalizes Groq request & response and passes signal', async () => {
    const create = vi.fn().mockResolvedValue({
      model: 'llama-3.3-70b-versatile',
      choices: [{ message: { content: 'Groq answer' } }],
      usage: { prompt_tokens: 12, completion_tokens: 8, total_tokens: 20 }
    });
    const provider = createGroqProvider({
      apiKey: 'fake-groq-key',
      model: 'llama-3.3-70b-versatile',
      timeoutMs: 12000,
      client: { chat: { completions: { create } } }
    });

    const controller = new AbortController();
    const res = await provider.generate({
      prompt: 'Hello Groq',
      systemInstruction: 'Speak clearly',
      temperature: 0.5,
      maxOutputTokens: 300,
      signal: controller.signal
    });

    expect(create).toHaveBeenCalledWith(
      {
        model: 'llama-3.3-70b-versatile',
        messages: [
          { role: 'system', content: 'Speak clearly' },
          { role: 'user', content: 'Hello Groq' }
        ],
        temperature: 0.5,
        max_tokens: 300
      },
      { signal: controller.signal, timeout: 12000 }
    );
    expect(res).toEqual({
      provider: 'groq',
      model: 'llama-3.3-70b-versatile',
      text: 'Groq answer',
      usage: { promptTokens: 12, completionTokens: 8, totalTokens: 20 }
    });
  });

  it('normalizes Sarvam SDK completions call, max_tokens mapping, and response', async () => {
    const completions = vi.fn().mockResolvedValue({
      model: 'sarvam-105b',
      choices: [{ message: { role: 'assistant', content: 'Sarvam response' } }],
      usage: { prompt_tokens: 14, completion_tokens: 7, total_tokens: 21 }
    });
    const provider = createSarvamProvider({
      apiKey: 'fake-sarvam-key',
      model: 'sarvam-105b',
      timeoutMs: 10000,
      client: { chat: { completions } }
    });

    const controller = new AbortController();
    const res = await provider.generate({
      prompt: 'Namaste',
      systemInstruction: 'Answer in Hindi',
      temperature: 0.3,
      maxOutputTokens: 200,
      signal: controller.signal
    });

    expect(completions).toHaveBeenCalledWith(
      {
        model: 'sarvam-105b',
        messages: [
          { role: 'system', content: 'Answer in Hindi' },
          { role: 'user', content: 'Namaste' }
        ],
        temperature: 0.3,
        max_tokens: 200
      },
      {
        abortSignal: controller.signal,
        timeoutInSeconds: 10,
        maxRetries: 0
      }
    );
    expect(res).toEqual({
      provider: 'sarvam',
      model: 'sarvam-105b',
      text: 'Sarvam response',
      usage: { promptTokens: 14, completionTokens: 7, totalTokens: 21 }
    });
  });

  it('classifies HTTP 401/400 as non-fallbackable and network/429/503 as fallbackable', async () => {
    const geminiAuth = createGeminiProvider({
      apiKey: 'fake',
      client: {
        models: {
          generateContent: vi.fn().mockRejectedValue(Object.assign(new Error('API key not valid'), { status: 401 }))
        }
      }
    });
    await expect(geminiAuth.generate({ prompt: 'hi' })).rejects.toMatchObject({
      name: 'ProviderError',
      provider: 'gemini',
      statusCode: 401,
      fallbackable: false
    });

    const groqNet = createGroqProvider({
      apiKey: 'fake',
      client: {
        chat: {
          completions: {
            create: vi.fn().mockRejectedValue(Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' }))
          }
        }
      }
    });
    await expect(groqNet.generate({ prompt: 'hi' })).rejects.toMatchObject({
      name: 'ProviderError',
      provider: 'groq',
      category: 'network_error',
      fallbackable: true
    });

    const sarvam429 = createSarvamProvider({
      apiKey: 'fake',
      client: {
        chat: {
          completions: vi.fn().mockRejectedValue(Object.assign(new Error('Too Many Requests'), { statusCode: 429 }))
        }
      }
    });
    try {
      await sarvam429.generate({ prompt: 'hi' });
      throw new Error('Expected rejection');
    } catch (err) {
      expect(err).toBeInstanceOf(ProviderError);
      expect(err.statusCode).toBe(429);
      expect(err.fallbackable).toBe(true);
    }
  });

  it('throws ConfigurationError if unconfigured provider generate() is invoked directly', async () => {
    const unconfigured = createGeminiProvider({ apiKey: '' });
    expect(unconfigured.configured).toBe(false);
    await expect(unconfigured.generate({ prompt: 'hi' })).rejects.toBeInstanceOf(ConfigurationError);
  });
});

# Multi-AI Router (Node.js)

A modular, production-ready Node.js AI API router integrating **Google Gemini**, **Groq**, and **Sarvam AI** with deterministic priority ordering, automatic fallback, circuit breaker cooldowns, automatic primary-provider recovery, Zod input validation, Pino structured logging, and comprehensive Vitest coverage.

---

## Architecture & Provider Priority

```
multi-ai-router/
├── package.json
├── .env.example
├── .gitignore
├── README.md
├── src/
│   ├── server.js                  # Entry point & graceful shutdown
│   ├── app.js                     # Express app, security headers, routes
│   ├── logger.js                  # Pino structured logger + key redaction
│   ├── config/env.js              # dotenv + Zod env validation
│   ├── providers/
│   │   ├── gemini.js              # Official @google/genai adapter
│   │   ├── groq.js                # Official groq-sdk adapter
│   │   └── sarvam.js              # Official sarvamai SDK adapter
│   ├── router/ai-router.js        # Unified askAI(), fallback & recovery
│   ├── middleware/
│   │   ├── error-handler.js       # Safe error serialization & key redaction
│   │   ├── request-id.js          # Request correlation IDs (X-Request-Id)
│   │   └── rate-limit.js          # Express rate limiter
│   └── utils/
│       ├── errors.js              # Normalized error classification
│       ├── retry.js               # Bounded retry helper
│       └── timeout.js             # AbortController hard timeout wrapper
└── tests/
    ├── providers.test.js
    ├── router.test.js
    └── api.test.js
```

### Default Priority & Automatic Fallback

1. **Google Gemini** (`@google/genai`) — Primary provider
2. **Groq** (`groq-sdk`) — Secondary provider
3. **Sarvam AI** (`sarvamai`) — Third provider

- **Automatic Fallback**: If a provider encounters a temporary error (`408`, `429`, `500`, `502`, `503`, `504`, network failure, DNS error, timeout, or transient overload), the router automatically tries the next configured provider.
- **No Fallback on Client / Auth / Config Errors**: `400` invalid request, `401` invalid API key, `403` permission denied, `404` unsupported model, or invalid user input stops immediately so configuration mistakes are surfaced rather than masked.

### Automatic Provider Recovery

Every incoming request always starts at priority #1 (Gemini):
- If `PROVIDER_COOLDOWN_MS=0`, every request attempts Gemini immediately; as soon as Gemini recovers, traffic automatically returns to Gemini.
- If `PROVIDER_COOLDOWN_MS>0` (default `15000` ms), a temporary failure puts that provider into cooldown for `PROVIDER_COOLDOWN_MS` milliseconds to avoid repeated timeouts. Once the cooldown expires, the next request automatically retries the primary provider (`half-open` probe) and restores it to `operational` on success.

---

## API Keys & Model Configuration

1. Obtain API keys from:
   - **Google Gemini**: [Google AI Studio](https://aistudio.google.com/apikey)
   - **Groq**: [Groq Console](https://console.groq.com/keys)
   - **Sarvam AI**: [Sarvam AI Dashboard](https://dashboard.sarvam.ai/)
2. Copy `.env.example` to `.env` and fill in your secrets:

```bash
cp .env.example .env
```

Never commit `.env` or expose keys in logs or client code.

### Supported Models

| Provider | Env Var | Default Model | Notes |
| --- | --- | --- | --- |
| Gemini | `GEMINI_MODEL` | `gemini-2.5-flash` | Note: newer Gemini keys may require `gemini-3.5-flash-lite` or `gemini-3.5-flash` if `gemini-2.5-flash` is restricted for new accounts (`HTTP 404`). |
| Groq | `GROQ_MODEL` | `llama-3.3-70b-versatile` | Fast open-weight inference via `groq-sdk` (if restricted on your Groq org, set `openai/gpt-oss-20b`, `openai/gpt-oss-120b`, or `qwen/qwen3.8-27b`). |
| Sarvam | `SARVAM_MODEL` | `sarvam-105b` | Flagship 128K Sarvam chat model (`sarvam-105b` or `sarvam-105b-conversations` in `sarvamai`). |

At least **one** provider key (`GEMINI_API_KEY`, `GROQ_API_KEY`, or `SARVAM_API_KEY`) must be configured; missing keys mark only those providers unavailable while startup fails fast if all three are empty.

---

## Sarvam AI Requirements & Limitations

- **Official SDK & Auth**: Uses `sarvamai` (`SarvamAIClient` initialized with `apiSubscriptionKey`, sending `api-subscription-key` against `https://api.sarvam.ai/v1/chat/completions`).
- **Supported Models (`v1/chat/completions`)**: `sarvam-105b` and `sarvam-105b-conversations`.
- **Parameters & Differences**:
  - Supports `messages` (`system`, `user`, `assistant`), `temperature`, and `max_tokens` (mapped cleanly from the unified `maxOutputTokens` argument).
  - Supports only `n = 1` completion choice.
  - Note: `sarvam-105b` has reasoning enabled by default, so `max_tokens` budgets include reasoning tokens before final text; internal SDK retries are disabled (`maxRetries: 0`) and abort timeouts use `AbortSignal` + `timeoutInSeconds`.

---

## Installation & Running

**Requirements:** Node.js `20+` (built for Node.js `22+` ES modules).

```bash
npm install
cp .env.example .env
# Edit .env with your API keys

# Development mode (auto-reload)
npm run dev

# Production mode
npm start

# Run automated unit & API tests (mocked providers, no network required)
npm test
```

---

## API Usage & Curl Examples

### Health Check

```bash
curl http://localhost:3000/health
```

### Provider Configuration & Availability Status

```bash
curl http://localhost:3000/api/providers
```

Note: `configured: true` indicates an API key is present, whereas `verified` tracks real runtime verification (`null` before first use, `true` after a verified response, `false` after failure) and `available` reflects cooldown/auth state.

### Chat Completion (`POST /api/chat`)

```bash
curl -X POST http://localhost:3000/api/chat \
  -H "Content-Type: application/json" \
  -d '{
    "prompt": "Explain artificial intelligence in 2 sentences.",
    "systemInstruction": "You are a concise technical assistant.",
    "temperature": 0.7,
    "maxOutputTokens": 500
  }'
```

Example response:

```json
{
  "success": true,
  "text": "Artificial intelligence enables machines to learn patterns from data and perform tasks requiring human-like reasoning.",
  "provider": "gemini",
  "model": "gemini-3.5-flash-lite",
  "fallbackUsed": false,
  "requestId": "6f7b9a10-2e3b-4c5d-8a11-9c8b7a6f5e4d"
}
```

---

## Adding Another AI Provider

1. Create `src/providers/<name>.js` exporting `create<Name>Provider({ apiKey, model, timeoutMs, client })` returning `{ name, configured, model, generate }`.
2. Wrap errors with `normalizeProviderError('<name>', err)` and return `{ provider, model, text, usage }`.
3. Add env vars in `src/config/env.js` and `.env.example`, then append the provider key to `DEFAULT_PRIORITY` in `src/router/ai-router.js`.

---

## Troubleshooting Rate Limits & Authentication Errors

- **HTTP `429` Rate Limit**: Router automatically falls back to the next provider and enters cooldown (`PROVIDER_COOLDOWN_MS`). Adjust `PROVIDER_COOLDOWN_MS` or upgrade provider tier if sustained traffic causes frequent fallbacks.
- **HTTP `401` / `403` Auth Error**: Router stops fallback immediately with `authentication_failed` / `permission_denied`. Verify your key in `.env` has no trailing spaces/quotes and has active quota/permissions.
- **HTTP `404` Model Unavailable**: Update `GEMINI_MODEL`, `GROQ_MODEL`, or `SARVAM_MODEL` in `.env` (for example, `GEMINI_MODEL=gemini-3.5-flash-lite`).
- **Timeouts (`408`)**: Increase `REQUEST_TIMEOUT_MS` in `.env` if prompts generate large responses or reasoning models take longer.

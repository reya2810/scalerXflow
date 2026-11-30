# Dual Siri-Style Intelligent AI Voice Agents — Architecture, Setup & Browser Report

## 1. Architecture Overview

Both **Dukaan Dost** (port `8001`) and **Multi-AI Router** (port `3000`) share a modular voice-agent engine (`shared-voice-engine/`), streaming Server-Sent Events (SSE), ordered sentence-by-sentence TTS playback, centralized single-owner microphone arbitration, and strict server-side tool registries.

### Voice Session State Machine
`IDLE -> LISTENING -> TRANSCRIBING -> UNDERSTANDING -> THINKING -> EXECUTING_TOOLS -> VERIFYING -> SPEAKING -> LISTENING`  
Additional explicit states: `INTERRUPTED`, `WAITING_FOR_CONFIRMATION`, `RECOVERING`, `ERROR`, `STOPPED`.

### Shared Voice Engine Modules (`shared-voice-engine/`)
1. `voice-session-manager.js`: Manages `sessionId`, `conversationId`, monotonic `turnId`/`requestId`, and interrupted turn sets.
2. `microphone-controller.js`: `CentralMicrophoneController` ensures a single owner across Continuous Hands-Free and Push-to-Talk modes, prevents overlapping `SpeechRecognition` instances, omits competing `AudioContext` start chimes, distinguishes intentional stops (`_callerStopped`) from transient Chrome `aborted` errors (`<= 2` bounded recovery retries), handles denied permissions/unsupported browsers cleanly, and exposes `backendSttProvider` for backend STT fallback.
3. `audio-playback-manager.js`: `AudioPlaybackManager` implements per-sentence WAV/TTS prefetch with `AbortController`, sequential non-overlapping `<audio>` playback, speaking speed (`0.75x–1.5x`), pause/resume/cancel, blob URL cleanup, and Chrome macOS `speechSynthesis` watchdog fallback.
4. `voice-orchestrator.js`: `SiriVoiceOrchestrator` + SSE parser + immediate barge-in interruption handler + 5 distinct subsystem status channels (`microphoneStatus`, `aiProviderStatus`, `toolExecutionStatus`, `ttsStatus`, `sessionStatus`).

---

## 2. Multi-AI Router (`multi-ai-router/`)

- **Providers Retained**: Gemini (`gemini-3.5-flash-lite` via `@google/genai` `generateContentStream`), Groq (`openai/gpt-oss-20b` via `groq-sdk` `chat.completions.create({ stream: true })`), Sarvam (`sarvam-105b` via `sarvamai` `chat.completions({ ... , stream: true })`).
- **Routing & Telemetry**: Falls back `Gemini -> Groq -> Sarvam` strictly **before** the first response token is yielded; locks onto the active provider once streaming begins (never concatenates partial answers). Tracks `provider`, `model`, `requestId`, `sessionId`, `turnId`, `firstTokenLatencyMs`, `totalLatencyMs`, `timeout`, `failureReason`, `fallbackReason`, and `completionStatus`.
- **Secure Tools & Auth**:
  - `POST /api/auth/session` (HMAC-SHA256 session tokens)
  - `GET /api/tools` and `POST /api/tool` (`401` unauthenticated, role enforcement, Zod argument validation, confirmation gate + `idempotencyKey` on `clear_conversation`)
  - `POST /api/chat/stream` (SSE streaming), `POST /api/tts` (macOS `say`/`afconvert` WAV), `POST /api/stt` (Groq Whisper `whisper-large-v3-turbo` optional backend STT)
  - Web UI at `GET /voice`

---

## 3. Dukaan Dost (`backend/`, `index.html`, `js/`)

- **Transport**: Tested runtime verified `websockets`/`wsproto` is not installed (`PY_WS: False`), so live streaming uses FastAPI `StreamingResponse` SSE (`POST /api/voice/stream`), with `/api/voice/tts` WAV synthesis.
- **Business Tool Registry (`backend/tool_registry.py`)**:
  - Exposed via `GET /api/agent/tools` and authenticated `POST /api/agent/tool` (`401` unauthenticated).
  - Enforces role-based authorization (`owner`/`admin` vs `family` blocked with `403` on `delete_product`, price edits, `add_product`), Pydantic argument validation, confirmation gate before DB writes, `idempotency_key` deduplication via `audit_logs`, and post-commit SQL verification (`verified: True`).
  - Supported tools: `get_today_sales`, `get_sales_by_date`, `compare_sales`, `get_sales_summary`, `get_sales_report`, `search_products`, `get_product_details`, `add_product`, `update_product`, `delete_product`, `get_low_stock_products`, `search_customers`, `get_customer_details`, `get_customer_purchase_history`, `get_inventory_summary`, `update_stock`, `check_product_availability`, `get_business_summary`, `calculate_sales_trends`, `generate_business_report`.

---

## 4. Setup & Running Locally

```bash
# 1. Start Multi-AI Router (expects .env in multi-ai-router/ with GEMINI_API_KEY, GROQ_API_KEY, SARVAM_API_KEY)
cd multi-ai-router && npm install && npm start
# Open http://localhost:3000/voice

# 2. Start Dukaan Dost (from project root)
python3 -m uvicorn backend.main:app --host 127.0.0.1 --port 8001
# Open http://127.0.0.1:8001/
```

---

## 5. Verification & Browser Report

- **Automated Verification**:
  - `python3 -m unittest discover -s tests` (includes business queries, SSE streaming, Tanglish context, RBAC/idempotency/confirmation security tests, and JavaScriptCore `jsc` FSM + transient mic `aborted` retry tests).
  - `cd multi-ai-router && npm test` (Vitest suites covering providers, routing fallback, Tanglish/context, SSE first-token lock, shared voice engine mic arbitration, barge-in interruption, and `/api/tool` auth/idempotency).
  - Live HTTP smoke checks verified `200 OK` SSE streams and `RIFF` WAV synthesis on both local servers.
- **Actual Chrome Mic Hardware Limitation**: Neither Playwright, Selenium, Google Chrome binary CLI, nor `chrome_devtools` MCP server tools (`d7cd6d36-f412-41ae-b484-58fe2e53f0b1` confirmed `chrome_devtools` MCP unavailable) were present in this environment. Therefore real Chrome DevTools & physical microphone capture testing across Phases 1–3 and Phase 10 could not be executed automatically and remain outstanding for manual Chrome verification at [http://127.0.0.1:8001/](http://127.0.0.1:8001/) and [http://localhost:3000/voice](http://localhost:3000/voice).

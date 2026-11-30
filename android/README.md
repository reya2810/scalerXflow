# Dukaan Dost — Native Android Gemini Nano Wrapper (AICore + ML Kit GenAI)

This directory provides a compatible native Android WebView host for **Dukaan Dost** that connects to the exact same FastAPI backend, SQL database, and JWT shopkeeper accounts as the website, while adding **on-device Gemini Nano** support via **Android AICore** and the **ML Kit GenAI Prompt API**.

## Architecture

- **Primary On-Device AI (when supported)**: Uses `com.google.mlkit:genai-prompt` backed by Android AICore (`com.google.android.aicore`) on supported Android devices. No Gemini Nano API key is used or required.
- **Availability Check**: `GeminiNanoBridge.checkStatus()` checks `FeatureStatus` (`AVAILABLE`, `DOWNLOADABLE`, `DOWNLOADING`, `UNAVAILABLE`) before attempting on-device inference.
- **Model Download Handling**: If status is `DOWNLOADABLE`, the web UI offers a "Download On-Device Model" action wired to `GeminiNanoBridge.requestDownload()`.
- **Backend Validation & Integer-Paise Pricing**: Structured JSON returned by Gemini Nano is sent to `/api/ai/validate_nano`, which verifies items and calculates all totals using the backend's integer-paise engine (`backend/pricing.py`).
- **Automatic Cloud Fallback**: On unsupported Android devices, desktop/mobile browsers, or complex analytical queries, Dukaan Dost automatically uses the backend `/api/ai/interpret` endpoint (which uses the official Gemini Cloud API via server-side `GEMINI_API_KEY`).

## Build & Run

1. Open `android/` in Android Studio (AGP 8.5+, Kotlin 1.9+, JDK 17).
2. Set `DUKAAN_SERVER_URL` in `app/build.gradle.kts` (`http://10.0.2.2:8000` for Android Emulator pointing to local FastAPI, or your LAN/HTTPS server URL).
3. Run on a Gemini Nano / AICore-capable Android device to test `window.DukaanAndroidNano`, or on any emulator/phone to verify clean fallback to backend AI.

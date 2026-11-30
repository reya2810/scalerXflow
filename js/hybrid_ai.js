/**
 * Dukaan Dost — Hybrid Gemini Nano + Cloud Fallback Client Bridge.
 * - Checks native Android AICore / ML Kit GenAI bridge (window.DukaanAndroidNano) or Chrome Built-in AI.
 * - Never invents a Gemini Nano API key or fakes availability in unsupported browsers.
 * - Passes any on-device Nano JSON intent through /api/ai/validate_nano so integer-paise
 *   arithmetic, SQL validation, and confirmation always remain authoritative on the backend.
 */
(function (global) {
  'use strict';

  let nanoState = {
    environment: 'web_browser',
    status: 'checking', // 'available' | 'downloadable' | 'downloading' | 'unavailable' | 'error'
    provider: 'cloud_fallback',
    detail: 'Checking on-device Gemini Nano availability…',
    cloudConfigured: false
  };

  async function detectCapabilities() {
    // 1. Check server cloud fallback status
    try {
      const srv = await global.DukaanAPI.request('/api/ai/status', { method: 'GET' });
      nanoState.cloudConfigured = Boolean(srv.gemini_cloud_configured);
    } catch (e) {
      nanoState.cloudConfigured = false;
    }

    // 2. Check native Android AICore + ML Kit GenAI bridge
    if (global.DukaanAndroidNano && typeof global.DukaanAndroidNano.checkAvailability === 'function') {
      nanoState.environment = 'android_aicore_webview';
      try {
        const resRaw = global.DukaanAndroidNano.checkAvailability();
        const res = typeof resRaw === 'string' ? JSON.parse(resRaw) : resRaw;
        if (res.status === 'AVAILABLE') {
          nanoState.status = 'available';
          nanoState.provider = 'gemini_nano_android_aicore';
          nanoState.detail = 'Gemini Nano ready on-device (Android AICore / ML Kit GenAI).';
          return nanoState;
        }
        if (res.status === 'DOWNLOADABLE') {
          nanoState.status = 'downloadable';
          nanoState.provider = 'cloud_fallback';
          nanoState.detail = 'Gemini Nano model is downloadable on this Android device; using Cloud/Server fallback until downloaded.';
          return nanoState;
        }
        nanoState.status = 'unavailable';
        nanoState.provider = 'cloud_fallback';
        nanoState.detail = res.message || 'Android AICore Gemini Nano is unsupported on this device; using Cloud/Server fallback.';
        return nanoState;
      } catch (err) {
        nanoState.status = 'error';
        nanoState.provider = 'cloud_fallback';
        nanoState.detail = 'Gemini Nano bridge error: ' + err.message + '. Using Cloud/Server fallback.';
        return nanoState;
      }
    }

    // 3. Check Chrome Built-in Prompt API (if available in supported browsers)
    try {
      const lm = global.LanguageModel || (global.ai && global.ai.languageModel);
      if (lm && typeof lm.availability === 'function') {
        const avail = await lm.availability();
        nanoState.environment = 'chrome_builtin_ai';
        if (avail === 'available' || avail === 'readily') {
          nanoState.status = 'available';
          nanoState.provider = 'gemini_nano_chrome_builtin';
          nanoState.detail = 'Gemini Nano ready on-device (Chrome Built-in AI).';
          return nanoState;
        }
        if (avail === 'downloadable' || avail === 'after-download') {
          nanoState.status = 'downloadable';
          nanoState.provider = 'cloud_fallback';
          nanoState.detail = 'Chrome Gemini Nano model can be downloaded; using Cloud/Server fallback.';
          return nanoState;
        }
      }
    } catch (e) { /* not available */ }

    // 4. Honest web-only browser status
    nanoState.environment = 'web_browser';
    nanoState.status = 'unavailable';
    nanoState.provider = nanoState.cloudConfigured ? 'gemini_cloud_api' : 'server_deterministic_fallback';
    nanoState.detail = nanoState.cloudConfigured
      ? 'Gemini Nano is unavailable in this browser — using official Gemini Cloud API fallback on backend.'
      : 'Gemini Nano is unavailable in this browser — using secure backend SQL NLU engine (set GEMINI_API_KEY on server for Gemini Cloud fallback).';
    return nanoState;
  }

  async function downloadNanoModel() {
    if (global.DukaanAndroidNano && typeof global.DukaanAndroidNano.downloadModel === 'function') {
      nanoState.status = 'downloading';
      nanoState.detail = 'Downloading Gemini Nano model via Android AICore…';
      const outRaw = global.DukaanAndroidNano.downloadModel();
      const out = typeof outRaw === 'string' ? JSON.parse(outRaw) : outRaw;
      return detectCapabilities().then(function (st) {
        return Object.assign({ downloadResult: out }, st);
      });
    }
    return nanoState;
  }

  /**
   * Run hybrid interpretation:
   * - Uses on-device Gemini Nano for fast intent extraction when available and no complex multi-day analysis is needed.
   * - Validates Nano's structured JSON on the backend (/api/ai/validate_nano) for integer-paise pricing & SQL safety.
   * - Falls back cleanly to /api/ai/interpret (Cloud Gemini / deterministic backend) if Nano is unavailable, returns unsupported, or errors.
   */
  async function interpretHybrid(text, langCode, confidence, pending, lastSaved, productsCatalog) {
    const isComplexAnalysis = /(analysis|recommend|profit|compare|yesterday|trend|report|monthly)/i.test(text || '');

    if (nanoState.status === 'available' && !isComplexAnalysis && !pending) {
      try {
        let rawJson = null;
        if (nanoState.provider === 'gemini_nano_android_aicore' && global.DukaanAndroidNano) {
          const catalogBrief = (productsCatalog || []).slice(0, 30).map(function (p) { return p.name; }).join(', ');
          const nanoOut = global.DukaanAndroidNano.interpretOnDevice(text, langCode, catalogBrief);
          rawJson = typeof nanoOut === 'string' ? JSON.parse(nanoOut) : nanoOut;
        } else if (nanoState.provider === 'gemini_nano_chrome_builtin') {
          const lm = global.LanguageModel || (global.ai && global.ai.languageModel);
          const session = await lm.create({
            initialPrompts: [{
              role: 'system',
              content: 'Extract kirana shop intent as JSON ONLY: {intent, customer, product, quantity, payment_type, items}. Never calculate totals or output SQL.'
            }]
          });
          const respStr = await session.prompt(text);
          session.destroy();
          const match = respStr.match(/\{[\s\S]*\}/);
          if (match) rawJson = JSON.parse(match[0]);
        }

        if (rawJson && rawJson.intent && rawJson.intent !== 'UNKNOWN_COMMAND') {
          const validated = await global.DukaanAPI.request('/api/ai/validate_nano', {
            method: 'POST',
            body: JSON.stringify({
              nano_json: rawJson,
              original_text: text,
              lang: langCode,
              provider: nanoState.provider
            })
          });
          if (validated && validated.status && validated.status !== 'fallback_needed') {
            return validated;
          }
        }
      } catch (err) {
        // Runtime error in on-device Nano -> fall back cleanly to Cloud/Backend
      }
    }

    return global.DukaanAPI.interpret(text, langCode, confidence, pending, lastSaved);
  }

  global.DukaanHybridAI = {
    detectCapabilities: detectCapabilities,
    downloadNanoModel: downloadNanoModel,
    interpretHybrid: interpretHybrid,
    getState: function () { return nanoState; }
  };
})(window);

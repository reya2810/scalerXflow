/**
 * Dukaan Dost — Central Language & Voice Session Manager
 * Single source of truth for selected_language, speech_recognition_language,
 * tts_language, conversation_id, request_id, audio queue, cancellation epoch,
 * and client error telemetry.
 */
(function (global) {
  'use strict';

  let reqSeq = 0;

  const state = {
    selected_language: 'en-IN',
    speech_recognition_language: 'en-IN',
    tts_language: 'en-IN',
    conversation_id: 'conv-' + Date.now().toString(36),
    request_id: '',
    active_voice: 'checking',
    active_tts_request: null,
    current_response: null,
    audio_queue: [],
    playback_status: 'idle', // 'idle' | 'loading' | 'playing' | 'paused' | 'error' | 'interrupted'
    speech_rec_status: 'checking',
    ai_status: 'ready',
    tts_status: 'ready',
    cancellation_epoch: 0,
    last_successful_sync: '',
    last_error: null,
    recent_client_errors: []
  };

  function nextRequestId() {
    reqSeq += 1;
    state.request_id = 'req-' + Date.now() + '-' + reqSeq;
    return state.request_id;
  }

  function setSelectedLanguage(langCode) {
    const code = langCode || 'en-IN';
    state.cancellation_epoch += 1;
    state.selected_language = code;
    state.speech_recognition_language = code;
    state.tts_language = code;
    state.audio_queue = [];
    state.active_tts_request = null;
    if (global.DukaanVoice && typeof global.DukaanVoice.stopSpeaking === 'function') {
      global.DukaanVoice.stopSpeaking();
    }
    return state.cancellation_epoch;
  }

  function buildRequestMeta(explicitRequestId) {
    const reqId = explicitRequestId || nextRequestId();
    return {
      selected_language: state.selected_language,
      response_language: state.selected_language,
      speech_recognition_language: state.speech_recognition_language,
      tts_language: state.tts_language,
      conversation_id: state.conversation_id,
      request_id: reqId
    };
  }

  function validateResponseLanguage(res) {
    if (!res) return true;
    if (res.intent === 'CHANGE_LANGUAGE') return true;
    if (res.auto_switched_language && (res.detected_language || res.response_language || res.language)) {
      const detected = res.detected_language || res.response_language || res.language;
      state.selected_language = detected;
      state.speech_recognition_language = res.speech_recognition_language || detected;
      state.tts_language = res.tts_language || detected;
      return true;
    }
    const respLang = res.response_language || res.language;
    if (respLang && respLang !== state.selected_language) {
      recordError('/api/ai/interpret', 'language_mismatch', 0, 'blocked_wrong_language');
      return false;
    }
    return true;
  }

  function recordError(endpoint, category, httpStatus, recoveryStatus) {
    const entry = {
      timestamp: new Date().toISOString(),
      request_id: state.request_id || nextRequestId(),
      endpoint: String(endpoint || ''),
      error_category: String(category || 'unknown'),
      http_status: Number(httpStatus || 0),
      language: state.selected_language,
      recovery_status: String(recoveryStatus || 'reported')
    };
    state.last_error = entry;
    state.recent_client_errors.unshift(entry);
    if (state.recent_client_errors.length > 25) {
      state.recent_client_errors.length = 25;
    }
    try {
      if (typeof global.fetch === 'function' && global.navigator && global.navigator.onLine !== false) {
        global.fetch('/api/diagnostics/log', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(entry)
        }).catch(function () { /* optional */ });
      }
    } catch (e) { /* optional */ }
    return entry;
  }

  function updateStatus(partial) {
    Object.assign(state, partial || {});
  }

  function getState() {
    return state;
  }

  function getDiagnostics() {
    return {
      selected_language: state.selected_language,
      speech_recognition_language: state.speech_recognition_language,
      tts_language: state.tts_language,
      conversation_id: state.conversation_id,
      request_id: state.request_id,
      active_voice: state.active_voice,
      playback_status: state.playback_status,
      speech_rec_status: state.speech_rec_status,
      ai_status: state.ai_status,
      tts_status: state.tts_status,
      audio_queue_length: state.audio_queue.length,
      cancellation_epoch: state.cancellation_epoch,
      last_successful_sync: state.last_successful_sync,
      last_error: state.last_error,
      recent_client_errors: state.recent_client_errors.slice(0, 15)
    };
  }

  global.DukaanVoiceSession = {
    nextRequestId: nextRequestId,
    setSelectedLanguage: setSelectedLanguage,
    buildRequestMeta: buildRequestMeta,
    validateResponseLanguage: validateResponseLanguage,
    recordError: recordError,
    updateStatus: updateStatus,
    getState: getState,
    getDiagnostics: getDiagnostics
  };
})(window);

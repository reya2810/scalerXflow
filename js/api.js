/**
 * Dukaan Dost — Backend REST + WebSocket Client with IndexedDB Offline Fallback.
 * Never claims a transaction was saved until backend confirms it; queues offline entries safely.
 */
(function (global) {
  'use strict';

  const TOKEN_KEY = 'dukaan_jwt_token';
  const USER_KEY = 'dukaan_user_json';
  const SETTINGS_KEY = 'dukaan_settings_v2';

  let ws = null;
  let wsConnected = false;

  function getSettings() {
    try {
      const s = JSON.parse(global.localStorage.getItem(SETTINGS_KEY) || '{}');
      return Object.assign({
        language: 'en-IN',
        voiceSpeed: 0.92,
        voiceMuted: false,
        autoReadConfirmations: true,
        highlightWords: true
      }, s);
    } catch (e) {
      return { language: 'en-IN', voiceSpeed: 0.92, voiceMuted: false, autoReadConfirmations: true, highlightWords: true };
    }
  }

  function saveSettings(partial) {
    const next = Object.assign(getSettings(), partial);
    try {
      global.localStorage.setItem(SETTINGS_KEY, JSON.stringify(next));
    } catch (e) { /* ignore */ }
    return next;
  }

  function getToken() {
    try { return global.localStorage.getItem(TOKEN_KEY) || ''; } catch (e) { return ''; }
  }

  function getUser() {
    try { return JSON.parse(global.localStorage.getItem(USER_KEY) || 'null'); } catch (e) { return null; }
  }

  function setSession(token, user) {
    try {
      if (token) {
        global.localStorage.setItem(TOKEN_KEY, token);
        global.localStorage.setItem(USER_KEY, JSON.stringify(user));
      } else {
        global.localStorage.removeItem(TOKEN_KEY);
        global.localStorage.removeItem(USER_KEY);
      }
    } catch (e) { /* ignore */ }
  }

  async function request(path, opts) {
    const options = Object.assign({}, opts || {});
    const headers = Object.assign({ 'Content-Type': 'application/json' }, options.headers || {});
    const token = getToken();
    if (token) headers['Authorization'] = 'Bearer ' + token;
    options.headers = headers;

    const resp = await fetch(path, options);
    const data = await resp.json().catch(function () { return {}; });
    if (!resp.ok) {
      const err = new Error(data.detail || ('HTTP ' + resp.status));
      err.status = resp.status;
      throw err;
    }
    return data;
  }

  function makeClientTxId() {
    return 'tx-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8);
  }

  async function connectVoiceSocket(onMessage) {
    try {
      const st = await request('/api/ai/status', { method: 'GET' });
      if (!st || !st.websocket_supported) {
        wsConnected = false;
        return;
      }
      const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
      ws = new WebSocket(proto + '//' + location.host + '/ws/voice');
      ws.onopen = function () { wsConnected = true; };
      ws.onclose = function () { wsConnected = false; ws = null; };
      ws.onerror = function () { wsConnected = false; };
      ws.onmessage = function (ev) {
        try {
          const msg = JSON.parse(ev.data);
          if (onMessage) onMessage(msg);
        } catch (e) { /* ignore */ }
      };
    } catch (e) {
      wsConnected = false;
    }
  }

  async function interpret(text, lang, confidence, pending, lastSaved) {
    const sess = global.DukaanVoiceSession;
    const meta = sess
      ? sess.buildRequestMeta()
      : {
          selected_language: lang,
          response_language: lang,
          speech_recognition_language: lang,
          tts_language: lang,
          conversation_id: 'default',
          request_id: 'req-' + Date.now()
        };
    if (sess && sess.getState().selected_language !== lang) {
      sess.setSelectedLanguage(lang);
      meta.selected_language = lang;
      meta.response_language = lang;
      meta.speech_recognition_language = lang;
      meta.tts_language = lang;
    }

    if (global.navigator && global.navigator.onLine === false) {
      if (global.DukaanParser) {
        const local = global.DukaanParser.parseUtterance(text, { pending: pending, confidence: confidence });
        return { offline: true, localFallback: local };
      }
      throw new Error('Device is offline.');
    }

    try {
      const res = await request('/api/ai/interpret', {
        method: 'POST',
        body: JSON.stringify(Object.assign({
          text: text,
          lang: lang,
          confidence: confidence,
          pending: pending || null,
          last_saved: lastSaved || null
        }, meta))
      });
      if (sess) sess.updateStatus({ ai_status: 'ok' });
      return Object.assign({ offline: false }, res);
    } catch (err) {
      if (sess) {
        sess.updateStatus({ ai_status: 'error' });
        sess.recordError('/api/ai/interpret', 'api_interpret_failed', err.status || 0, 'error_shown_no_fake_data');
      }
      throw err;
    }
  }

  async function executeConfirmed(structuredJson, lang) {
    const clientTxId = makeClientTxId();
    if (navigator.onLine !== false) {
      try {
        const res = await request('/api/ai/execute', {
          method: 'POST',
          body: JSON.stringify({
            structured_json: structuredJson,
            confirmed: true,
            client_tx_id: clientTxId,
            lang: lang
          })
        });
        return { savedOnline: true, response: res };
      } catch (err) {
        if (err.status && err.status >= 400 && err.status < 500) {
          throw err;
        }
      }
    }

    // Queue locally in IndexedDB with unique client_tx_id to avoid duplicate sync
    await global.DukaanIDB.queueTransaction({
      client_tx_id: clientTxId,
      timestamp: Date.now(),
      structured_json: structuredJson,
      summary: (structuredJson.intent || 'entry') + ': ' + (structuredJson.item || structuredJson.customer || structuredJson.supplier || '') + ' ₹' + (structuredJson.amount || 0)
    });
    return { savedOnline: false, queuedOffline: true, client_tx_id: clientTxId };
  }

  async function syncPendingQueue() {
    const queue = await global.DukaanIDB.getPendingQueue();
    if (!queue.length) return { syncedCount: 0, errors: [] };
    const res = await request('/api/sync', {
      method: 'POST',
      body: JSON.stringify({ items: queue, confirmed: true })
    });
    for (let i = 0; i < res.synced.length; i++) {
      await global.DukaanIDB.removePendingTransaction(res.synced[i].client_tx_id);
    }
    return { syncedCount: res.synced.length, errors: res.errors || [] };
  }

  async function fetchDashboard() {
    const sess = global.DukaanVoiceSession;
    if (global.navigator && global.navigator.onLine === false) {
      const cached = await global.DukaanIDB.loadSnapshot();
      return { online: false, offline: true, data: cached };
    }
    try {
      const data = await request('/api/dashboard', { method: 'GET' });
      await global.DukaanIDB.saveSnapshot(data);
      if (sess) sess.updateStatus({ last_successful_sync: data.last_sync_at || new Date().toISOString() });
      return { online: true, data: data };
    } catch (err) {
      // Online API failure: NEVER silently display old cached metrics as live shop totals
      if (sess) {
        sess.recordError('/api/dashboard', 'database_fetch_failed', err.status || 0, 'error_reported');
      }
      return { online: false, error: err.message, data: null };
    }
  }

  global.DukaanAPI = {
    getSettings: getSettings,
    saveSettings: saveSettings,
    getToken: getToken,
    getUser: getUser,
    setSession: setSession,
    request: request,
    connectVoiceSocket: connectVoiceSocket,
    isWsConnected: function () { return wsConnected; },
    interpret: interpret,
    executeConfirmed: executeConfirmed,
    syncPendingQueue: syncPendingQueue,
    fetchDashboard: fetchDashboard
  };
})(window);

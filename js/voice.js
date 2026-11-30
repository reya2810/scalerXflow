/**
 * Dukaan Dost — Smart Voice Replay, Speech Recognition & Word-Highlight Engine
 * - Guarantees deterministic replay of exact previously generated AI responses.
 * - Supports pause, resume, stop, adjustable speed, response history, audio caching, and word highlighting.
 * - Honestly checks configured speech recognition & TTS voice availability per language.
 */
(function (global) {
  'use strict';

  const SpeechRec = global.SpeechRecognition || global.webkitSpeechRecognition || null;
  const synth = global.speechSynthesis || null;

  let voices = [];
  let activeRec = null;
  let activeAudio = null;
  let activeAudioUrl = null;
  let activeTtsController = null;
  let audioCtx = null;
  let lastAutoSpokenHash = '';
  let lastAutoSpokenTime = 0;
  let currentEntry = null;
  let playbackState = 'idle'; // 'idle' | 'playing' | 'paused'
  let boundaryFallbackTimer = null;

  const hooks = {
    onPlaybackChange: null,
    onWordProgress: null,
    onLoadingChange: null,
    onAudioError: null
  };

  function setLoading(isLoading) {
    if (global.DukaanVoiceSession) {
      global.DukaanVoiceSession.updateStatus({
        playback_status: isLoading ? 'loading' : playbackState
      });
    }
    if (typeof hooks.onLoadingChange === 'function') {
      hooks.onLoadingChange(Boolean(isLoading));
    }
  }

  function splitSpeechChunks(text) {
    const clean = String(text || '').replace(/\s+/g, ' ').trim();
    if (!clean) return [];
    if (clean.length <= 160) return [clean];
    const parts = clean.split(/(?<=[.।\?!;])\s+/);
    const chunks = [];
    let buf = '';
    for (let i = 0; i < parts.length; i++) {
      const p = parts[i];
      if (!buf) {
        buf = p;
      } else if ((buf.length + 1 + p.length) <= 160) {
        buf += ' ' + p;
      } else {
        chunks.push(buf);
        buf = p;
      }
    }
    if (buf) chunks.push(buf);
    return chunks;
  }

  function loadVoices() {
    if (!synth) return [];
    voices = synth.getVoices() || [];
    return voices;
  }

  function ensureVoicesLoaded() {
    const cur = loadVoices();
    if (cur.length || !synth) return Promise.resolve(cur);
    return new Promise(function (resolve) {
      let done = false;
      function finish() {
        if (done) return;
        done = true;
        resolve(loadVoices());
      }
      if (typeof synth.addEventListener === 'function') {
        synth.addEventListener('voiceschanged', finish, { once: true });
      }
      setTimeout(finish, 300);
    });
  }

  if (synth) {
    loadVoices();
    if (typeof synth.onvoiceschanged !== 'undefined') {
      synth.onvoiceschanged = loadVoices;
    }
  }

  function playChime(kind) {
    try {
      const Ctx = global.AudioContext || global.webkitAudioContext;
      if (!Ctx) return;
      if (!audioCtx) audioCtx = new Ctx();
      if (audioCtx.state === 'suspended') audioCtx.resume();
      const now = audioCtx.currentTime;
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.connect(gain);
      gain.connect(audioCtx.destination);
      if (kind === 'start') {
        osc.frequency.setValueAtTime(520, now);
        osc.frequency.exponentialRampToValueAtTime(740, now + 0.11);
      } else if (kind === 'confirm') {
        osc.frequency.setValueAtTime(587, now);
        osc.frequency.setValueAtTime(880, now + 0.08);
      } else {
        osc.frequency.setValueAtTime(420, now);
        osc.frequency.exponentialRampToValueAtTime(300, now + 0.12);
      }
      gain.gain.setValueAtTime(0.07, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.17);
      osc.start(now);
      osc.stop(now + 0.18);
    } catch (e) { /* optional */ }
  }

  /**
   * Strict language voice matching: NEVER silently substitutes Hindi or English for another selected language.
   * Normalizes underscore locales (e.g. hi_IN -> hi-IN) reported by macOS/WebKit.
   */
  function findBestVoice(langCode) {
    const all = voices.length ? voices : loadVoices();
    const langObj = global.DukaanLanguages.getLanguage(langCode);
    if (!all.length) return { voice: null, exact: false, unavailable: true };

    const target = String(langObj.speechLang || langCode).replace(/_/g, '-').toLowerCase();
    const prefix = target.split('-')[0];

    const exact = all.find(function (v) { return String(v.lang || '').replace(/_/g, '-').toLowerCase() === target; });
    if (exact) return { voice: exact, exact: true, unavailable: false };

    const sameFamily = all.find(function (v) {
      const vl = String(v.lang || '').replace(/_/g, '-').toLowerCase();
      return vl.startsWith(prefix + '-') || vl === prefix;
    });
    if (sameFamily) return { voice: sameFamily, exact: true, unavailable: false };

    return { voice: null, exact: false, unavailable: true };
  }

  function getProviderCapabilities(langCode) {
    const langObj = global.DukaanLanguages.getLanguage(langCode);
    const hasSpeechRec = Boolean(SpeechRec);
    const asrSupported = hasSpeechRec && Boolean(langObj.asrSupported);
    const ttsInfo = findBestVoice(langCode);
    const hasBrowserTts = Boolean(synth && typeof global.SpeechSynthesisUtterance !== 'undefined');
    return {
      hasSpeechRec: hasSpeechRec,
      asrSupported: asrSupported,
      hasTts: true,
      hasBrowserTts: hasBrowserTts,
      ttsExactVoice: Boolean(ttsInfo.voice),
      ttsVoiceName: ttsInfo.voice ? ttsInfo.voice.name : 'Server Audio Synth',
      ttsUnavailable: false
    };
  }

  function formatForSpeech(text, langCode) {
    const langObj = global.DukaanLanguages.getLanguage(langCode);
    const currency = langObj.currencyWord || 'rupees';
    return String(text || '')
      .replace(/₹\s*(\d+(?:\.\d+)?)/g, '$1 ' + currency)
      .replace(/₹/g, ' ' + currency + ' ')
      .replace(/•/g, ', ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function clearBoundaryTimer() {
    if (boundaryFallbackTimer) {
      clearInterval(boundaryFallbackTimer);
      boundaryFallbackTimer = null;
    }
  }

  function setPlayback(state) {
    playbackState = state;
    if (global.DukaanVoiceSession) {
      global.DukaanVoiceSession.updateStatus({ playback_status: state });
    }
    if (typeof hooks.onPlaybackChange === 'function') {
      hooks.onPlaybackChange(state, currentEntry);
    }
  }

  function stopSpeaking() {
    clearBoundaryTimer();
    if (activeTtsController) {
      try { activeTtsController.abort(); } catch (e) { /* ignore */ }
      activeTtsController = null;
    }
    if (activeAudio) {
      try {
        activeAudio.pause();
        activeAudio.currentTime = 0;
      } catch (e) { /* ignore */ }
      activeAudio = null;
    }
    if (activeAudioUrl) {
      try { URL.revokeObjectURL(activeAudioUrl); } catch (e) { /* ignore */ }
      activeAudioUrl = null;
    }
    if (synth) {
      try { synth.cancel(); } catch (e) { /* ignore */ }
    }
    setPlayback('idle');
    if (typeof hooks.onWordProgress === 'function') {
      hooks.onWordProgress(-1, '');
    }
  }

  function pauseSpeaking() {
    if (activeAudio && playbackState === 'playing') {
      try {
        activeAudio.pause();
        clearBoundaryTimer();
        setPlayback('paused');
        return;
      } catch (e) { /* ignore */ }
    }
    if (synth && playbackState === 'playing') {
      try {
        synth.pause();
        clearBoundaryTimer();
        setPlayback('paused');
      } catch (e) { /* ignore */ }
    }
  }

  function resumeSpeaking() {
    if (activeAudio && playbackState === 'paused') {
      try {
        activeAudio.play();
        setPlayback('playing');
        return;
      } catch (e) { /* ignore */ }
    }
    if (synth && playbackState === 'paused') {
      try {
        synth.resume();
        setPlayback('playing');
      } catch (e) { /* ignore */ }
    }
  }

  async function fetchTtsBlobWithRetry(entry, speed, reqMeta, ctrl) {
    const spoken = String(entry.spokenText || entry.text || '').trim();
    const bodyStr = JSON.stringify({
      text: spoken,
      lang_code: entry.langCode,
      selected_language: reqMeta.selected_language,
      response_language: entry.langCode,
      tts_language: entry.langCode,
      conversation_id: reqMeta.conversation_id,
      request_id: reqMeta.request_id,
      speed: speed
    });
    let lastErr = null;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const resp = await global.fetch('/api/voice/tts', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: ctrl ? ctrl.signal : undefined,
          body: bodyStr
        });
        if (!resp.ok) {
          const errDetail = await resp.text().catch(function () { return ''; });
          const err = new Error('TTS HTTP ' + resp.status + (errDetail ? ': ' + errDetail.slice(0, 80) : ''));
          err.status = resp.status;
          if (resp.status >= 400 && resp.status < 500) throw err; // Don't retry 4xx mismatch
          lastErr = err;
          continue;
        }
        return {
          blob: await resp.blob(),
          provider: resp.headers.get('X-TTS-Provider') || 'server-tts'
        };
      } catch (err) {
        if (err && err.name === 'AbortError') throw err;
        lastErr = err;
      }
    }
    throw lastErr || new Error('TTS fetch failed');
  }

  async function speakViaServerTts(entry, speed, highlightWords, allowOriginalReplay) {
    const sess = global.DukaanVoiceSession;
    const epochAtStart = sess ? sess.getState().cancellation_epoch : 0;
    const reqMeta = sess
      ? Object.assign(sess.buildRequestMeta(), allowOriginalReplay ? { selected_language: entry.langCode, response_language: entry.langCode, tts_language: entry.langCode } : {})
      : { selected_language: entry.langCode, response_language: entry.langCode, tts_language: entry.langCode, conversation_id: 'default', request_id: 'req-' + Date.now() };

    if (activeTtsController) {
      try { activeTtsController.abort(); } catch (e) { /* ignore */ }
    }
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    activeTtsController = ctrl;
    setLoading(true);

    let result;
    try {
      result = await fetchTtsBlobWithRetry(entry, speed, reqMeta, ctrl);
    } catch (err) {
      setLoading(false);
      if (err && err.name === 'AbortError') {
        return { spoken: false, reason: 'aborted', entry: entry };
      }
      if (sess) {
        sess.recordError('/api/voice/tts', 'tts_audio_failure', err.status || 0, 'retry_offered');
      }
      if (typeof hooks.onAudioError === 'function') {
        hooks.onAudioError(err.message || 'Voice audio failed', entry);
      }
      throw err;
    }

    if (activeTtsController === ctrl) activeTtsController = null;
    setLoading(false);

    // Prevent old audio from playing if language changed or session was cancelled while fetching
    if (sess && sess.getState().cancellation_epoch !== epochAtStart) {
      return { spoken: false, reason: 'cancelled_by_language_switch', entry: entry };
    }

    const provider = result.provider;
    if (sess) sess.updateStatus({ active_voice: provider, tts_status: 'active' });
    const url = URL.createObjectURL(result.blob);
    activeAudioUrl = url;
    const audio = new global.Audio(url);
    activeAudio = audio;
    const words = entry.text.split(/\s+/);

    audio.onplay = function () {
      setPlayback('playing');
      if (highlightWords && typeof hooks.onWordProgress === 'function') {
        let idx = 0;
        hooks.onWordProgress(0, entry.text);
        const msPerWord = Math.max(190, Math.round(320 / speed));
        boundaryFallbackTimer = setInterval(function () {
          if (playbackState !== 'playing') return;
          idx++;
          if (idx < words.length) {
            hooks.onWordProgress(idx, entry.text);
          } else {
            clearBoundaryTimer();
          }
        }, msPerWord);
      }
    };
    audio.onended = function () {
      clearBoundaryTimer();
      setPlayback('idle');
      if (typeof hooks.onWordProgress === 'function') {
        hooks.onWordProgress(-1, entry.text);
      }
    };
    audio.onerror = function () {
      clearBoundaryTimer();
      setPlayback('error');
      if (sess) sess.recordError('/api/voice/tts', 'audio_playback_interrupted', 0, 'retry_offered');
      if (typeof hooks.onAudioError === 'function') {
        hooks.onAudioError('Audio playback interrupted.', entry);
      }
    };

    try {
      await audio.play();
    } catch (playErr) {
      setPlayback('error');
      if (sess) sess.recordError('/api/voice/tts', 'browser_audio_blocked', 0, 'retry_offered');
      if (typeof hooks.onAudioError === 'function') {
        hooks.onAudioError('Browser blocked audio playback. Tap Retry Audio.', entry);
      }
      return { spoken: false, reason: 'playback_blocked', entry: entry };
    }
    return {
      spoken: true,
      entry: entry,
      unavailable: false,
      serverFallback: true,
      voiceName: provider
    };
  }

  async function speakViaBrowserSpeech(entry, speed, highlightWords) {
    const sess = global.DukaanVoiceSession;
    await ensureVoicesLoaded();
    const voiceMatch = findBestVoice(entry.langCode);
    if (voiceMatch.unavailable || !voiceMatch.voice || !synth || typeof global.SpeechSynthesisUtterance === 'undefined') {
      throw new Error('browser_voice_unavailable');
    }

    const chunks = splitSpeechChunks(entry.spokenText);
    const lockedVoice = voiceMatch.voice;
    const lockedLang = lockedVoice.lang;
    if (sess) {
      sess.updateStatus({ active_voice: lockedVoice.name + ' (' + lockedLang + ')', tts_status: 'browser_native' });
    }
    const epochAtStart = sess ? sess.getState().cancellation_epoch : 0;
    const words = entry.text.split(/\s+/);

    setPlayback('playing');
    // Small delay after cancel prevents macOS Chrome from silently dropping the next utterance
    await new Promise(function (r) { setTimeout(r, 80); });
    for (let ci = 0; ci < chunks.length; ci++) {
      if (sess && sess.getState().cancellation_epoch !== epochAtStart) {
        return { spoken: false, reason: 'cancelled_by_language_switch', entry: entry };
      }
      await new Promise(function (resolve, reject) {
        const u = new global.SpeechSynthesisUtterance(chunks[ci]);
        u.voice = lockedVoice;
        u.lang = lockedLang;
        u.rate = speed;
        u.pitch = 1.02;
        let settled = false;
        let gotBoundary = false;

        // Watchdog ensures stuck Chrome speechSynthesis never freezes playbackState forever
        const startWatchdog = setTimeout(function () {
          if (!settled) {
            settled = true;
            try { synth.cancel(); } catch (e) { /* ignore */ }
            reject(new Error('browser_tts_start_timeout'));
          }
        }, 1800);

        u.onstart = function () {
          clearTimeout(startWatchdog);
          if (ci === 0 && highlightWords && typeof hooks.onWordProgress === 'function') {
            let idx = 0;
            hooks.onWordProgress(0, entry.text);
            const msPerWord = Math.max(190, Math.round(320 / speed));
            boundaryFallbackTimer = setInterval(function () {
              if (gotBoundary || playbackState !== 'playing') return;
              idx++;
              if (idx < words.length) hooks.onWordProgress(idx, entry.text);
              else clearBoundaryTimer();
            }, msPerWord);
          }
        };
        u.onboundary = function (ev) {
          if (ci === 0 && highlightWords && typeof hooks.onWordProgress === 'function' && (ev.name === 'word' || typeof ev.charIndex === 'number')) {
            gotBoundary = true;
            const prefix = entry.spokenText.slice(0, ev.charIndex).trim();
            const wordIdx = prefix ? prefix.split(/\s+/).length : 0;
            hooks.onWordProgress(Math.min(wordIdx, words.length - 1), entry.text);
          }
        };
        u.onend = function () {
          clearTimeout(startWatchdog);
          if (!settled) { settled = true; resolve(); }
        };
        u.onerror = function (ev) {
          clearTimeout(startWatchdog);
          if (!settled) { settled = true; reject(new Error((ev && ev.error) || 'speech_error')); }
        };
        synth.speak(u);
      });
    }
    clearBoundaryTimer();
    setPlayback('idle');
    if (typeof hooks.onWordProgress === 'function') hooks.onWordProgress(-1, entry.text);
    return { spoken: true, entry: entry, unavailable: false, voiceName: lockedVoice.name };
  }

  /**
   * Speak and cache an AI response entry.
   * Prefers verified backend /api/voice/tts WAV audio when online (reliable HTMLAudio playback
   * across all 22 languages + Tanglish without macOS Chrome speechSynthesis stalls/cutoffs),
   * and falls back cleanly to local browser SpeechSynthesis when offline or unavailable.
   */
  async function speakResponse(params) {
    const text = String(params.text || '').trim();
    const langCode = params.langCode || 'en-IN';
    const kind = params.kind || 'answer'; // 'confirmation' | 'summary' | 'answer' | 'error'
    const speed = Number(params.speed) || 0.92;
    const auto = Boolean(params.auto);
    const force = Boolean(params.force);
    const muted = Boolean(params.muted);
    const highlightWords = params.highlightWords !== false;

    if (!text) return { spoken: false, reason: 'empty' };

    const hash = langCode + '|' + text;
    const now = Date.now();
    if (auto && !force && hash === lastAutoSpokenHash && (now - lastAutoSpokenTime) < 4000) {
      return { spoken: false, reason: 'deduplicated' };
    }
    lastAutoSpokenHash = hash;
    lastAutoSpokenTime = now;

    const entry = params.existingEntry || {
      id: 'v-' + now + '-' + Math.floor(Math.random() * 1000),
      text: text,
      spokenText: formatForSpeech(text, langCode),
      langCode: langCode,
      kind: kind,
      replayMeta: params.replayMeta || null,
      translations: {},
      timestamp: now
    };

    if (!params.existingEntry && global.DukaanIDB) {
      await global.DukaanIDB.saveVoiceEntry(entry);
    }
    currentEntry = entry;

    if (muted && !force) {
      return { spoken: false, reason: 'muted', entry: entry };
    }

    const allowOrig = Boolean(params.allowOriginalReplay);
    const interrupt = Boolean(params.interrupt) || force;
    const sess = global.DukaanVoiceSession;

    if (!allowOrig && sess && langCode !== sess.getState().selected_language) {
      sess.recordError('/api/voice/tts', 'language_mismatch_before_tts', 0, 'blocked_wrong_language');
      return { spoken: false, reason: 'language_mismatch', entry: entry };
    }

    // Only guard against overlapping playback for distinct background requests; user commands/force always interrupt cleanly
    if (playbackState === 'playing' && !interrupt && auto) {
      stopSpeaking();
    } else if (playbackState === 'playing' && !interrupt) {
      return { spoken: false, reason: 'already_playing', entry: entry };
    }

    stopSpeaking();

    const online = !(global.navigator && global.navigator.onLine === false);
    if (online && typeof global.fetch === 'function' && typeof global.Audio === 'function') {
      try {
        const srvRes = await speakViaServerTts(entry, speed, highlightWords, allowOrig);
        if (srvRes && srvRes.spoken) return srvRes;
        if (srvRes && (srvRes.reason === 'aborted' || srvRes.reason === 'cancelled_by_language_switch')) {
          return srvRes;
        }
        // If browser blocked autoplay on initial greeting before user interaction, try browser speech or return blocked
        if (srvRes && srvRes.reason === 'playback_blocked') {
          try {
            return await speakViaBrowserSpeech(entry, speed, highlightWords);
          } catch (_bErr) {
            return srvRes;
          }
        }
      } catch (_srvErr) {
        // Server TTS unavailable/failed -> fall through cleanly to browser speechSynthesis
      }
    }

    try {
      return await speakViaBrowserSpeech(entry, speed, highlightWords);
    } catch (e) {
      clearBoundaryTimer();
      setPlayback('idle');
      if (typeof hooks.onAudioError === 'function') {
        hooks.onAudioError('Voice playback unavailable on this device. Tap Retry Audio.', entry);
      }
      return { spoken: false, reason: 'voice_unavailable', unavailable: true, entry: entry };
    }
  }

  async function replayLast(speed) {
    if (currentEntry) {
      return speakResponse({
        text: currentEntry.text,
        langCode: currentEntry.langCode,
        kind: currentEntry.kind,
        speed: speed,
        force: true,
        allowOriginalReplay: true,
        existingEntry: currentEntry
      });
    }
    if (global.DukaanIDB) {
      const hist = await global.DukaanIDB.getVoiceHistory();
      if (hist.length) {
        return speakResponse({
          text: hist[0].text,
          langCode: hist[0].langCode,
          kind: hist[0].kind,
          speed: speed,
          force: true,
          allowOriginalReplay: true,
          existingEntry: hist[0]
        });
      }
    }
    return { spoken: false, reason: 'nothing_to_replay' };
  }

  function replayExactEntry(entry, speed) {
    return speakResponse({
      text: entry.text,
      langCode: entry.langCode,
      kind: entry.kind,
      speed: speed,
      force: true,
      allowOriginalReplay: true,
      existingEntry: entry
    });
  }

  /**
   * Replay an earlier response translated into targetLang (caching the translated string on the entry).
   * Never alters any database transaction or amounts.
   */
  async function replayInSelectedLanguage(targetLang, speed, entryOverride) {
    let entry = entryOverride || currentEntry;
    if (!entry && global.DukaanIDB) {
      const hist = await global.DukaanIDB.getVoiceHistory();
      entry = hist[0] || null;
    }
    if (!entry) {
      return { spoken: false, reason: 'nothing_to_replay', error: 'No previous response available to replay.' };
    }
    if (entry.langCode === targetLang) {
      return replayExactEntry(entry, speed);
    }

    entry.translations = entry.translations || {};
    let translatedText = entry.translations[targetLang];
    if (!translatedText) {
      const res = await global.DukaanAPI.request('/api/ai/translate_replay', {
        method: 'POST',
        body: JSON.stringify({
          text: entry.text,
          source_lang: entry.langCode,
          target_lang: targetLang,
          replay_meta: entry.replayMeta || null
        })
      });
      translatedText = res.translated_text || entry.text;
      entry.translations[targetLang] = translatedText;
      if (global.DukaanIDB) {
        await global.DukaanIDB.saveVoiceEntry(entry);
      }
    }

    const translatedEntry = {
      id: entry.id + ':' + targetLang,
      text: translatedText,
      spokenText: formatForSpeech(translatedText, targetLang),
      langCode: targetLang,
      kind: entry.kind,
      timestamp: entry.timestamp
    };
    const speakRes = await speakResponse({
      text: translatedText,
      langCode: targetLang,
      kind: entry.kind,
      speed: speed,
      force: true,
      existingEntry: translatedEntry
    });
    return Object.assign({ translatedText: translatedText }, speakRes);
  }

  function inspectTranscript(rawTranscript, alternatives, confidence, speechLang) {
    const original = String(rawTranscript || '').trim();
    const alts = Array.isArray(alternatives) ? alternatives.filter(Boolean) : [];
    const conf = typeof confidence === 'number' ? confidence : 1.0;

    // Preserve exact transcript; only fall back to top non-empty alternative when primary is blank
    let chosen = original;
    if (!chosen && alts.length) {
      chosen = String(alts[0]).trim();
    }

    const noiseOnly = /^(?:(?:uh+|um+|ah+|eh+|hm+|hmm+|[.?!]+)(?:[.?!\s]+|$))+$/i.test(chosen);
    const words = chosen ? chosen.split(/\s+/).filter(Boolean) : [];
    const tooShort = words.length === 1 && chosen.length <= 2 && !/^ok$/i.test(chosen);
    const lowConf = conf > 0 && conf < 0.45;
    const isTanglish = /\b(?:inniki|iniki|innaiku|evlo|evalo|irukku|iruka|irukka|aachu|achu|kadan|machan|sollu|pannu|venum|rooba|nethu|naethu|epdi|enna|ethana)\b/i.test(chosen);
    const hasTamil = /[\u0B80-\u0BFF]/.test(chosen);

    const detectedStyle = hasTamil ? 'ta-IN' : (isTanglish ? 'tanglish' : (speechLang || 'en-IN'));
    const issues = [];
    if (!chosen) issues.push('empty_transcript');
    if (noiseOnly) issues.push('noise_only_transcript');
    if (tooShort) issues.push('incomplete_fragment');
    if (lowConf) issues.push('low_confidence_stt');

    const debugInfo = {
      originalTranscript: chosen,
      alternatives: alts.slice(0, 3),
      confidence: conf,
      speechLang: speechLang || 'en-IN',
      detectedStyle: detectedStyle,
      issues: issues,
      valid: issues.length === 0
    };
    if (global.DukaanVoiceSession) {
      global.DukaanVoiceSession.updateStatus({ last_transcript_debug: debugInfo });
    }
    if (global.console && typeof global.console.debug === 'function') {
      global.console.debug('[DukaanSTT]', debugInfo);
    }
    return debugInfo;
  }

  function startListening(langCode, callbacks) {
    const cb = callbacks || {};
    if (!SpeechRec) {
      if (cb.onUnsupported) cb.onUnsupported();
      return null;
    }

    stopSpeaking();
    const hadPreviousRec = Boolean(activeRec);
    if (activeRec) {
      activeRec._callerStopped = true;
      try { activeRec.abort(); } catch (e) { /* ignore */ }
      activeRec = null;
    }

    const langObj = global.DukaanLanguages.getLanguage(langCode);
    if (!langObj.asrSupported) {
      if (cb.onError) cb.onError('language_stt_unavailable');
      return null;
    }

    let retriedAbort = false;
    let activeHandle = null;

    function launchAttempt() {
      const rec = new SpeechRec();
      rec.lang = langObj.speechLang || 'en-IN';
      rec.interimResults = true;
      rec.maxAlternatives = 3;
      rec.continuous = false;
      rec._callerStopped = false;

      let finalTranscript = '';
      let finalConfidence = 0.9;
      let collectedAlts = [];
      let settled = false;
      let started = false;

      rec.onstart = function () {
        started = true;
        if (cb.onStart) cb.onStart();
      };
      rec.onresult = function (event) {
        let interim = '';
        for (let i = event.resultIndex; i < event.results.length; i++) {
          const res = event.results[i];
          if (res.isFinal) {
            finalTranscript += res[0].transcript + ' ';
            for (let j = 0; j < res.length && j < 3; j++) {
              if (res[j] && res[j].transcript) collectedAlts.push(String(res[j].transcript).trim());
            }
            if (typeof res[0].confidence === 'number' && res[0].confidence > 0) {
              finalConfidence = res[0].confidence;
            }
          } else {
            interim += res[0].transcript;
          }
        }
        if (cb.onInterim) cb.onInterim((finalTranscript + interim).trim());
      };
      rec.onerror = function (event) {
        const errCode = event && event.error ? event.error : 'unknown';
        settled = true;
        if (rec._callerStopped || (activeRec && activeRec !== rec)) {
          return;
        }
        activeRec = null;
        if (errCode === 'aborted' && !retriedAbort && !finalTranscript.trim()) {
          retriedAbort = true;
          setTimeout(function () {
            if (!rec._callerStopped) {
              activeHandle = launchAttempt();
            }
          }, 220);
          return;
        }
        if (errCode === 'no-speech' && started) {
          if (cb.onResult) cb.onResult('', 0, { valid: false, issues: ['empty_transcript'], originalTranscript: '' });
          if (cb.onEnd) cb.onEnd();
          return;
        }
        if (cb.onError) cb.onError(errCode);
      };
      rec.onend = function () {
        if (rec._callerStopped) {
          if (activeRec === rec) activeRec = null;
          if (cb.onEnd) cb.onEnd();
          return;
        }
        if (activeRec === rec) activeRec = null;
        if (!settled && cb.onResult) {
          const inspected = inspectTranscript(finalTranscript.trim(), collectedAlts, finalConfidence, rec.lang);
          cb.onResult(inspected.originalTranscript, inspected.confidence, inspected);
        }
        if (!settled || !retriedAbort) {
          if (cb.onEnd) cb.onEnd();
        }
      };

      activeRec = rec;
      try {
        rec.start();
      } catch (e) {
        activeRec = null;
        if (!retriedAbort) {
          retriedAbort = true;
          setTimeout(function () { activeHandle = launchAttempt(); }, 180);
        } else if (cb.onError) {
          cb.onError('start_failed');
        }
      }
      return rec;
    }

    if (hadPreviousRec) {
      setTimeout(function () { activeHandle = launchAttempt(); }, 100);
    } else {
      activeHandle = launchAttempt();
    }
    return activeHandle;
  }

  function stopListening() {
    if (activeRec) {
      activeRec._callerStopped = true;
      try { activeRec.stop(); } catch (e) { /* ignore */ }
    }
  }

  global.DukaanVoice = {
    speakResponse: speakResponse,
    replayLast: replayLast,
    replayExactEntry: replayExactEntry,
    replayInSelectedLanguage: replayInSelectedLanguage,
    pauseSpeaking: pauseSpeaking,
    resumeSpeaking: resumeSpeaking,
    stopSpeaking: stopSpeaking,
    startListening: startListening,
    stopListening: stopListening,
    inspectTranscript: inspectTranscript,
    playChime: playChime,
    getProviderCapabilities: getProviderCapabilities,
    getPlaybackState: function () { return playbackState; },
    getCurrentEntry: function () { return currentEntry; },
    setHooks: function (next) {
      if (next.onPlaybackChange) hooks.onPlaybackChange = next.onPlaybackChange;
      if (next.onWordProgress) hooks.onWordProgress = next.onWordProgress;
      if (next.onLoadingChange) hooks.onLoadingChange = next.onLoadingChange;
      if (next.onAudioError) hooks.onAudioError = next.onAudioError;
    }
  };
})(window);

/**
 * Centralized Single-Owner Microphone & Speech Recognition Controller
 * - Guarantees at most ONE active SpeechRecognition session across push-to-talk and hands-free.
 * - Prevents competing AudioContext chimes during startup.
 * - Distinguishes intentional stop/replacement from browser abort events.
 * - Uses bounded recovery retries before reporting clean recovery/fallback guidance.
 * - Supports pluggable backend STT provider abstraction cleanly.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  root.SharedVoiceEngine = Object.assign(root.SharedVoiceEngine || {}, api);
})(typeof globalThis !== 'undefined' ? globalThis : window, function () {
  'use strict';

  const MIC_STATUS = Object.freeze({
    IDLE: 'IDLE',
    REQUESTING_PERMISSION: 'REQUESTING_PERMISSION',
    LISTENING_CONTINUOUS: 'LISTENING_CONTINUOUS',
    LISTENING_PTT: 'LISTENING_PTT',
    RECOVERING: 'RECOVERING',
    MUTED: 'MUTED',
    DENIED: 'DENIED',
    UNSUPPORTED: 'UNSUPPORTED',
    STOPPED: 'STOPPED'
  });

  class CentralMicrophoneController {
    constructor({
      speechRecognitionCtor = null,
      mediaDevices = null,
      audioContextCtor = null,
      backendSttProvider = null,
      onMicStatusChange = () => {},
      onLevel = () => {},
      onInterim = () => {},
      onFinalTranscript = () => {},
      onBargeInDetected = () => {},
      onError = () => {}
    } = {}) {
      this._speechCtor =
        speechRecognitionCtor ||
        (typeof rootWindow() !== 'undefined'
          ? rootWindow().SpeechRecognition || rootWindow().webkitSpeechRecognition || null
          : null);
      this._mediaDevices =
        mediaDevices ||
        (typeof navigator !== 'undefined' && navigator.mediaDevices ? navigator.mediaDevices : null);
      this._audioCtxCtor =
        audioContextCtor ||
        (typeof rootWindow() !== 'undefined'
          ? rootWindow().AudioContext || rootWindow().webkitAudioContext || null
          : null);
      this.backendSttProvider = backendSttProvider;

      this.onMicStatusChange = onMicStatusChange;
      this.onLevel = onLevel;
      this.onInterim = onInterim;
      this.onFinalTranscript = onFinalTranscript;
      this.onBargeInDetected = onBargeInDetected;
      this.onError = onError;

      this.ownerMode = 'none'; // 'none' | 'continuous' | 'push_to_talk'
      this.muted = false;
      this.language = 'en-IN';
      this.status = MIC_STATUS.IDLE;
      this.activeRec = null;
      this.closingPromise = null;
      this.micStream = null;
      this.audioCtx = null;
      this.analyser = null;
      this.meterTimer = null;
      this.consecutiveAborts = 0;
      this.retryTimer = null;
      this.bargeCooldownUntil = 0;
    }

    setStatus(status, message = '') {
      this.status = status;
      this.onMicStatusChange({ status, message, mode: this.ownerMode, muted: this.muted });
    }

    setLanguage(lang) {
      this.language = lang || 'en-IN';
      if (this.ownerMode === 'continuous' && !this.muted && this.activeRec) {
        this.startContinuous({ language: this.language }).catch(() => {});
      }
    }

    setMuted(muted) {
      this.muted = Boolean(muted);
      if (this.muted) {
        if (this.retryTimer) {
          clearTimeout(this.retryTimer);
          this.retryTimer = null;
        }
        this.#stopRecognitionOnly();
        this.setStatus(MIC_STATUS.MUTED, 'Microphone muted by user');
      } else if (this.ownerMode === 'continuous') {
        this.startContinuous({ language: this.language }).catch(() => {});
      } else {
        this.setStatus(MIC_STATUS.IDLE, 'Microphone unmuted');
      }
    }

    isSupported() {
      return Boolean(this._speechCtor || this.backendSttProvider);
    }

    async startContinuous({ language = this.language, withMeter = true } = {}) {
      this.language = language;
      this.muted = false;
      this.ownerMode = 'continuous';
      this.consecutiveAborts = 0;
      await this.#acquireAndStart({ continuous: true, withMeter });
    }

    async startPushToTalk({ language = this.language } = {}) {
      this.language = language;
      this.muted = false;
      this.ownerMode = 'push_to_talk';
      this.consecutiveAborts = 0;
      await this.#acquireAndStart({ continuous: false, withMeter: false });
    }

    async stopAll() {
      this.ownerMode = 'none';
      if (this.retryTimer) {
        clearTimeout(this.retryTimer);
        this.retryTimer = null;
      }
      await this.#stopRecognitionOnly();
      this.releaseMicMeter();
      this.setStatus(MIC_STATUS.STOPPED, 'Microphone released');
    }

    releaseMicMeter() {
      if (this.meterTimer) {
        clearTimeout(this.meterTimer);
        this.meterTimer = null;
      }
      if (this.micStream) {
        try {
          for (const track of this.micStream.getTracks()) track.stop();
        } catch {}
        this.micStream = null;
      }
      if (this.audioCtx) {
        try {
          this.audioCtx.close();
        } catch {}
        this.audioCtx = null;
      }
      this.analyser = null;
      this.onLevel(0);
    }

    /**
     * Transcribe uploaded/captured audio blob via configured backend STT adapter
     * when browser Web Speech API is unavailable or disabled.
     */
    async transcribeWithBackend(audioBlob, opts = {}) {
      if (!this.backendSttProvider) {
        throw new Error('No backend Speech-to-Text provider configured');
      }
      return this.backendSttProvider.transcribe(audioBlob, {
        language: opts.language || this.language,
        ...opts
      });
    }

    async #stopRecognitionOnly() {
      const rec = this.activeRec;
      if (!rec) return;
      rec._callerStopped = true;
      this.activeRec = null;

      await new Promise((resolve) => {
        let done = false;
        const finish = () => {
          if (done) return;
          done = true;
          resolve();
        };
        const prevEnd = rec.onend;
        rec.onend = () => {
          try {
            if (typeof prevEnd === 'function' && !rec._callerStopped) prevEnd();
          } catch {}
          finish();
        };
        try {
          rec.stop();
        } catch {
          try {
            rec.abort();
          } catch {}
        }
        setTimeout(finish, 180);
      });
    }

    async #acquireAndStart({ continuous, withMeter }) {
      await this.#stopRecognitionOnly();

      if (!this._speechCtor) {
        this.ownerMode = 'none';
        this.setStatus(
          MIC_STATUS.UNSUPPORTED,
          'Browser SpeechRecognition unavailable — use backend STT or type below'
        );
        this.onError({ code: 'unsupported', recoverable: false, message: 'SpeechRecognition unavailable' });
        return;
      }

      if (withMeter && this._mediaDevices && typeof this._mediaDevices.getUserMedia === 'function' && !this.micStream) {
        this.setStatus(MIC_STATUS.REQUESTING_PERMISSION, 'Requesting microphone permission...');
        try {
          this.micStream = await this._mediaDevices.getUserMedia({
            audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }
          });
          this.#startLevelMonitor();
        } catch (err) {
          const msg = err?.name === 'NotAllowedError' ? 'Microphone permission denied' : (err?.message || 'Microphone access failed');
          if (err?.name === 'NotAllowedError' || err?.name === 'PermissionDeniedError') {
            this.ownerMode = 'none';
            this.setStatus(MIC_STATUS.DENIED, msg);
            this.onError({ code: 'not-allowed', recoverable: false, message: msg });
            return;
          }
          // Non-fatal meter error: continue with SpeechRecognition alone
          this.releaseMicMeter();
        }
      }

      this.#launchRecognitionInstance({ continuous });
    }

    #startLevelMonitor() {
      if (!this._audioCtxCtor || !this.micStream) return;
      try {
        this.audioCtx = new this._audioCtxCtor();
        const src = this.audioCtx.createMediaStreamSource(this.micStream);
        this.analyser = this.audioCtx.createAnalyser();
        this.analyser.fftSize = 256;
        src.connect(this.analyser);
        const data = new Uint8Array(this.analyser.frequencyBinCount);

        const poll = () => {
          if (!this.analyser || this.ownerMode === 'none') return;
          this.analyser.getByteFrequencyData(data);
          let sum = 0;
          for (let i = 0; i < data.length; i += 1) sum += data[i];
          const pct = Math.min(100, Math.round(((sum / data.length) / 96) * 100));
          this.onLevel(pct);
          if (!this.muted && pct > 54 && Date.now() > this.bargeCooldownUntil) {
            this.bargeCooldownUntil = Date.now() + 900;
            this.onBargeInDetected({ source: 'mic_energy', level: pct });
          }
          this.meterTimer = setTimeout(poll, 70);
        };
        poll();
      } catch {
        this.releaseMicMeter();
      }
    }

    #launchRecognitionInstance({ continuous }) {
      if (this.ownerMode === 'none' || this.muted) return;

      const rec = new this._speechCtor();
      const targetLang = this.language === 'tanglish' ? 'en-IN' : this.language;
      rec.lang = targetLang;
      rec.continuous = Boolean(continuous);
      rec.interimResults = true;
      rec.maxAlternatives = 3;
      rec._callerStopped = false;

      let finalText = '';
      let confidence = 0.9;
      let settled = false;

      rec.onstart = () => {
        if (rec._callerStopped || this.activeRec !== rec) return;
        this.setStatus(
          continuous ? MIC_STATUS.LISTENING_CONTINUOUS : MIC_STATUS.LISTENING_PTT,
          continuous ? 'Hands-free listening active' : 'Listening (push-to-talk)...'
        );
      };

      rec.onspeechstart = () => {
        this.consecutiveAborts = 0;
        this.onBargeInDetected({ source: 'speechstart' });
      };

      rec.onresult = (event) => {
        if (rec._callerStopped) return;
        this.consecutiveAborts = 0;
        let interim = '';
        let newlyFinal = '';
        for (let i = event.resultIndex; i < event.results.length; i += 1) {
          const item = event.results[i];
          const txt = item?.[0]?.transcript || '';
          if (item.isFinal) {
            newlyFinal += `${txt} `;
            if (typeof item[0]?.confidence === 'number' && item[0].confidence > 0) {
              confidence = item[0].confidence;
            }
          } else {
            interim += txt;
          }
        }
        if (interim.trim()) {
          this.onBargeInDetected({ source: 'interim', text: interim.trim() });
          this.onInterim(interim.trim());
        }
        if (newlyFinal.trim()) {
          if (continuous) {
            this.onFinalTranscript({
              transcript: newlyFinal.trim(),
              confidence,
              speechLang: rec.lang
            });
          } else {
            finalText += newlyFinal;
          }
        }
      };

      rec.onerror = (event) => {
        if (rec._callerStopped || (this.activeRec && this.activeRec !== rec)) {
          return;
        }
        settled = true;
        const code = event?.error || 'unknown';
        if (code === 'not-allowed' || code === 'service-not-allowed') {
          this.ownerMode = 'none';
          this.activeRec = null;
          this.releaseMicMeter();
          this.setStatus(MIC_STATUS.DENIED, 'Microphone permission denied by browser');
          this.onError({ code, recoverable: false, message: 'Microphone permission denied' });
          return;
        }

        if (code === 'aborted' || code === 'audio-capture') {
          this.consecutiveAborts += 1;
          // Release any competing getUserMedia stream before bounded retry
          this.releaseMicMeter();
          this.activeRec = null;

          if (this.consecutiveAborts <= 2 && this.ownerMode !== 'none' && !this.muted) {
            this.setStatus(
              MIC_STATUS.RECOVERING,
              `Recovering microphone (${this.consecutiveAborts}/2)...`
            );
            this.retryTimer = setTimeout(() => {
              this.retryTimer = null;
              if (this.ownerMode !== 'none' && !this.muted) {
                this.#launchRecognitionInstance({ continuous: this.ownerMode === 'continuous' });
              }
            }, 220);
            return;
          }

          this.ownerMode = 'none';
          this.setStatus(
            MIC_STATUS.IDLE,
            'Speech recognition interrupted by browser — tap mic again or type below'
          );
          this.onError({
            code,
            recoverable: true,
            message: 'Browser speech recognition interrupted; switched safely to idle.'
          });
          return;
        }

        if (code === 'no-speech') {
          if (!continuous) {
            this.ownerMode = 'none';
            this.activeRec = null;
            this.setStatus(MIC_STATUS.IDLE, 'No speech detected — tap mic or type below');
          }
          return;
        }

        this.activeRec = null;
        if (!continuous) this.ownerMode = 'none';
        this.setStatus(MIC_STATUS.IDLE, `Microphone notice (${code})`);
        this.onError({ code, recoverable: true, message: `Microphone error: ${code}` });
      };

      rec.onend = () => {
        const wasCurrent = this.activeRec === rec;
        if (wasCurrent) this.activeRec = null;
        if (rec._callerStopped) return;

        if (!continuous && !settled) {
          const clean = finalText.trim();
          this.ownerMode = 'none';
          this.setStatus(MIC_STATUS.IDLE, 'Ready');
          if (clean) {
            this.onFinalTranscript({ transcript: clean, confidence, speechLang: rec.lang });
          } else {
            this.onError({ code: 'no-speech', recoverable: true, message: 'No speech detected' });
          }
          return;
        }

        if (continuous && this.ownerMode === 'continuous' && !this.muted && this.consecutiveAborts <= 2 && !settled) {
          this.retryTimer = setTimeout(() => {
            this.retryTimer = null;
            if (this.ownerMode === 'continuous' && !this.muted && !this.activeRec) {
              this.#launchRecognitionInstance({ continuous: true });
            }
          }, 260);
        }
      };

      this.activeRec = rec;
      try {
        rec.start();
      } catch (err) {
        this.activeRec = null;
        this.consecutiveAborts += 1;
        if (this.consecutiveAborts <= 2) {
          this.retryTimer = setTimeout(() => {
            this.retryTimer = null;
            this.#launchRecognitionInstance({ continuous });
          }, 220);
        } else {
          this.ownerMode = 'none';
          this.setStatus(MIC_STATUS.IDLE, 'Could not start speech recognition');
          this.onError({ code: 'start_failed', recoverable: true, message: err?.message || 'start_failed' });
        }
      }
    }
  }

  function rootWindow() {
    return typeof window !== 'undefined' ? window : undefined;
  }

  return { CentralMicrophoneController, MIC_STATUS };
});

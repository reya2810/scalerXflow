/**
 * Shared Audio Playback & Streaming Sentence TTS Manager
 * - Generates speech sentence by sentence (earliest safe start).
 * - Preserves strict sequential chunk playback with zero audio overlap.
 * - Supports pause, resume, speed adjustment (0.75x-1.25x), immediate cancellation,
 *   blob URL cleanup, and turn/requestId staleness gating.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  root.SharedVoiceEngine = Object.assign(root.SharedVoiceEngine || {}, api);
})(typeof globalThis !== 'undefined' ? globalThis : window, function () {
  'use strict';

  const TTS_STATUS = Object.freeze({
    IDLE: 'IDLE',
    BUFFERING: 'BUFFERING',
    SPEAKING: 'SPEAKING',
    PAUSED: 'PAUSED',
    MUTED: 'MUTED',
    CANCELLED: 'CANCELLED',
    ERROR: 'ERROR'
  });

  class AudioPlaybackManager {
    constructor({
      ttsEndpoint = '/api/tts',
      buildRequestBody = ({ sentence, language, requestId, speed }) => ({
        text: sentence,
        language,
        speed,
        requestId
      }),
      fetchFn = typeof fetch === 'function' ? fetch.bind(globalThis) : null,
      createAudioFn = typeof Audio === 'function' ? (src) => new Audio(src) : null,
      createObjectUrlFn = typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function'
        ? (blob) => URL.createObjectURL(blob)
        : null,
      revokeObjectUrlFn = typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function'
        ? (url) => URL.revokeObjectURL(url)
        : () => {},
      speechSynthesisObj = typeof window !== 'undefined' ? window.speechSynthesis : null,
      SpeechUtteranceCtor = typeof window !== 'undefined' ? window.SpeechSynthesisUtterance : null,
      onTtsStatusChange = () => {},
      onSpeakingStart = () => {},
      onSpeakingEnd = () => {}
    } = {}) {
      this.ttsEndpoint = ttsEndpoint;
      this.buildRequestBody = buildRequestBody;
      this.fetchFn = fetchFn;
      this.createAudioFn = createAudioFn;
      this.createObjectUrlFn = createObjectUrlFn;
      this.revokeObjectUrlFn = revokeObjectUrlFn;
      this.speechSynthesisObj = speechSynthesisObj;
      this.SpeechUtteranceCtor = SpeechUtteranceCtor;
      this.onTtsStatusChange = onTtsStatusChange;
      this.onSpeakingStart = onSpeakingStart;
      this.onSpeakingEnd = onSpeakingEnd;

      this.epoch = 0;
      this.activeRequestId = null;
      this.streamDone = false;
      this.queue = [];
      this.playing = false;
      this.paused = false;
      this.muted = false;
      this.speed = 0.95;
      this.currentAudio = null;
      this.currentUrl = null;
      this.currentController = null;
      this.status = TTS_STATUS.IDLE;
    }

    setStatus(status, detail = '') {
      this.status = status;
      this.onTtsStatusChange({ status, detail, speed: this.speed, muted: this.muted });
    }

    startTurn(requestId, speed = this.speed) {
      this.cancelAll({ silent: true });
      this.activeRequestId = requestId;
      this.streamDone = false;
      this.paused = false;
      if (speed) this.speed = Number(speed) || 0.95;
      this.epoch += 1;
      this.setStatus(this.muted ? TTS_STATUS.MUTED : TTS_STATUS.BUFFERING, 'Preparing audio');
      return this.epoch;
    }

    setSpeed(speed) {
      this.speed = Math.max(0.75, Math.min(1.5, Number(speed) || 0.95));
      if (this.currentAudio) {
        this.currentAudio.playbackRate = this.speed;
      }
    }

    setMuted(muted) {
      this.muted = Boolean(muted);
      if (this.currentAudio) {
        this.currentAudio.muted = this.muted;
      }
      if (this.muted) {
        this.setStatus(TTS_STATUS.MUTED, 'Voice output muted');
      } else if (this.playing) {
        this.setStatus(TTS_STATUS.SPEAKING, 'Voice output active');
      }
    }

    pause() {
      if (!this.playing) return false;
      this.paused = true;
      if (this.currentAudio) {
        try {
          this.currentAudio.pause();
        } catch {}
      }
      this.setStatus(TTS_STATUS.PAUSED, 'Playback paused');
      return true;
    }

    resume() {
      if (!this.paused) return false;
      this.paused = false;
      if (this.currentAudio) {
        try {
          this.currentAudio.play();
        } catch {}
      }
      this.setStatus(TTS_STATUS.SPEAKING, 'Playback resumed');
      return true;
    }

    cancelAll({ silent = false } = {}) {
      this.epoch += 1;
      this.activeRequestId = null;
      this.streamDone = true;
      this.paused = false;
      for (const item of this.queue) {
        try {
          item.controller?.abort();
        } catch {}
      }
      this.queue = [];
      if (this.currentController) {
        try {
          this.currentController.abort();
        } catch {}
        this.currentController = null;
      }
      if (this.currentAudio) {
        try {
          this.currentAudio.pause();
          this.currentAudio.src = '';
        } catch {}
        this.currentAudio = null;
      }
      if (this.currentUrl) {
        try {
          this.revokeObjectUrlFn(this.currentUrl);
        } catch {}
        this.currentUrl = null;
      }
      if (this.speechSynthesisObj) {
        try {
          this.speechSynthesisObj.cancel();
        } catch {}
      }
      this.playing = false;
      if (!silent) {
        this.setStatus(TTS_STATUS.CANCELLED, 'Audio cancelled');
      }
    }

    enqueueSentence({ sentence, requestId, language = 'en-IN' }) {
      const clean = String(sentence || '').trim();
      if (!clean) return false;
      if (this.activeRequestId && requestId && requestId !== this.activeRequestId) {
        return false;
      }
      const turnEpoch = this.epoch;
      const controller = typeof AbortController === 'function' ? new AbortController() : null;
      let audioPromise = null;

      if (!this.muted && this.fetchFn && this.createAudioFn) {
        audioPromise = this.fetchFn(this.ttsEndpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller?.signal,
          body: JSON.stringify(
            this.buildRequestBody({
              sentence: clean,
              language,
              requestId,
              speed: this.speed
            })
          )
        }).then((res) => {
          if (!res.ok) throw new Error(`TTS HTTP ${res.status}`);
          return res.blob();
        });
        audioPromise.catch(() => {});
      }

      this.queue.push({
        sentence: clean,
        language,
        epoch: turnEpoch,
        controller,
        audioPromise
      });
      this.#drain();
      return true;
    }

    markStreamComplete(requestId) {
      if (this.activeRequestId && requestId && requestId !== this.activeRequestId) return;
      this.streamDone = true;
      if (!this.playing && this.queue.length === 0) {
        this.setStatus(TTS_STATUS.IDLE, 'Completed');
        this.onSpeakingEnd(requestId);
      }
    }

    async #drain() {
      if (this.playing) return;
      const activeTurn = this.epoch;

      while (this.queue.length > 0) {
        if (this.epoch !== activeTurn) return;
        const item = this.queue.shift();
        if (!item || item.epoch !== this.epoch) continue;

        if (!this.playing) {
          this.playing = true;
          this.setStatus(this.muted ? TTS_STATUS.MUTED : TTS_STATUS.SPEAKING, 'Speaking');
          this.onSpeakingStart(this.activeRequestId);
        }

        if (this.muted) continue;

        this.currentController = item.controller;
        try {
          if (item.audioPromise && this.createAudioFn && this.createObjectUrlFn) {
            const blob = await item.audioPromise;
            if (item.epoch !== this.epoch) return;
            await this.#playBlob(blob, item.epoch);
          } else {
            await this.#playBrowserSpeech(item.sentence, item.language, item.epoch);
          }
        } catch (err) {
          if (item.epoch !== this.epoch || err?.name === 'AbortError') return;
          try {
            await this.#playBrowserSpeech(item.sentence, item.language, item.epoch);
          } catch (fbErr) {
            this.setStatus(TTS_STATUS.ERROR, fbErr?.message || 'TTS playback failed');
          }
        } finally {
          this.currentController = null;
        }
      }

      if (this.epoch === activeTurn) {
        this.playing = false;
        if (this.streamDone) {
          this.setStatus(TTS_STATUS.IDLE, 'Ready');
          this.onSpeakingEnd(this.activeRequestId);
        }
      }
    }

    #playBlob(blob, expectedEpoch) {
      return new Promise((resolve, reject) => {
        if (expectedEpoch !== this.epoch) return resolve();
        const url = this.createObjectUrlFn(blob);
        this.currentUrl = url;
        const audio = this.createAudioFn(url);
        audio.muted = this.muted;
        try {
          audio.playbackRate = this.speed;
        } catch {}
        this.currentAudio = audio;

        const cleanup = () => {
          if (this.currentAudio === audio) this.currentAudio = null;
          if (this.currentUrl === url) {
            this.revokeObjectUrlFn(url);
            this.currentUrl = null;
          }
        };

        audio.onended = () => {
          cleanup();
          resolve();
        };
        audio.onerror = () => {
          cleanup();
          reject(new Error('Audio element error'));
        };

        const p = audio.play();
        if (p && typeof p.catch === 'function') {
          p.catch((err) => {
            cleanup();
            reject(err);
          });
        }
      });
    }

    #playBrowserSpeech(text, language, expectedEpoch) {
      return new Promise((resolve) => {
        if (expectedEpoch !== this.epoch || !this.speechSynthesisObj || !this.SpeechUtteranceCtor) {
          return resolve();
        }
        const utter = new this.SpeechUtteranceCtor(text);
        utter.lang = language === 'tamil' || language === 'ta-IN' ? 'ta-IN' : 'en-IN';
        utter.rate = this.speed;
        let done = false;
        const finish = () => {
          if (done) return;
          done = true;
          clearTimeout(timer);
          resolve();
        };
        const timer = setTimeout(finish, Math.max(2400, Math.min(9000, text.length * 85)));
        utter.onend = finish;
        utter.onerror = finish;
        this.speechSynthesisObj.speak(utter);
      });
    }
  }

  return { AudioPlaybackManager, TTS_STATUS };
});

/**
 * Shared Voice Session Manager
 * Tracks explicit voice session lifecycle, session IDs, monotonic turn/request IDs,
 * and ensures stopped sessions cannot process stale background events.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  root.SharedVoiceEngine = Object.assign(root.SharedVoiceEngine || {}, api);
})(typeof globalThis !== 'undefined' ? globalThis : window, function () {
  'use strict';

  function createId(prefix) {
    return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  }

  class VoiceSessionManager {
    constructor({ conversationId = null } = {}) {
      this.sessionId = createId('sess');
      this.conversationId = conversationId || this.sessionId;
      this.active = false;
      this.stopped = false;
      this.turnCounter = 0;
      this.activeTurnId = null;
      this.activeRequestId = null;
      this.interruptedTurns = new Set();
    }

    startSession() {
      if (this.stopped) {
        this.sessionId = createId('sess');
      }
      this.active = true;
      this.stopped = false;
      return this.sessionId;
    }

    stopSession() {
      this.active = false;
      this.stopped = true;
      if (this.activeTurnId) {
        this.interruptedTurns.add(this.activeTurnId);
      }
      this.activeTurnId = null;
      this.activeRequestId = null;
    }

    beginTurn(customRequestId = null) {
      this.turnCounter += 1;
      const turnId = `${this.sessionId}-t${this.turnCounter}`;
      const requestId = customRequestId || createId('req');
      this.activeTurnId = turnId;
      this.activeRequestId = requestId;
      return {
        sessionId: this.sessionId,
        conversationId: this.conversationId,
        turnId,
        requestId
      };
    }

    markInterrupted(turnId = this.activeTurnId) {
      if (turnId) {
        this.interruptedTurns.add(turnId);
      }
      if (turnId === this.activeTurnId) {
        this.activeTurnId = null;
        this.activeRequestId = null;
      }
    }

    isRequestCurrent(requestId, turnId = null) {
      if (this.stopped) return false;
      if (requestId && this.activeRequestId !== requestId) return false;
      if (turnId && this.interruptedTurns.has(turnId)) return false;
      return true;
    }
  }

  return { VoiceSessionManager, createId };
});

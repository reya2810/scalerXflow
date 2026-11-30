/**
 * Safe, verified agent planning & tool execution helpers for Multi-AI Router.
 * Implements goal -> steps -> tool selection -> execute/confirm -> verify
 * without breaking general conversational AI routing.
 */

function evaluateArithmeticExpression(rawExpr) {
  const expr = String(rawExpr || '').trim();
  if (!expr || !/^[\d\s+\-*/().%]+$/.test(expr)) {
    return null;
  }

  // Recursive descent parser supporting +, -, *, /, %, parentheses
  let pos = 0;

  function skipWs() {
    while (pos < expr.length && /\s/.test(expr[pos])) pos += 1;
  }

  function parseExpression() {
    let val = parseTerm();
    if (val === null) return null;
    while (true) {
      skipWs();
      const op = expr[pos];
      if (op === '+' || op === '-') {
        pos += 1;
        const rhs = parseTerm();
        if (rhs === null) return null;
        val = op === '+' ? val + rhs : val - rhs;
      } else {
        break;
      }
    }
    return val;
  }

  function parseTerm() {
    let val = parseFactor();
    if (val === null) return null;
    while (true) {
      skipWs();
      const op = expr[pos];
      if (op === '*' || op === '/' || op === '%') {
        pos += 1;
        const rhs = parseFactor();
        if (rhs === null) return null;
        if ((op === '/' || op === '%') && rhs === 0) return null;
        if (op === '*') val *= rhs;
        else if (op === '/') val /= rhs;
        else val %= rhs;
      } else {
        break;
      }
    }
    return val;
  }

  function parseFactor() {
    skipWs();
    if (expr[pos] === '+' || expr[pos] === '-') {
      const sign = expr[pos] === '-' ? -1 : 1;
      pos += 1;
      const inner = parseFactor();
      return inner === null ? null : sign * inner;
    }
    if (expr[pos] === '(') {
      pos += 1;
      const inner = parseExpression();
      skipWs();
      if (inner === null || expr[pos] !== ')') return null;
      pos += 1;
      return inner;
    }
    const start = pos;
    let seenDot = false;
    while (pos < expr.length && (/\d/.test(expr[pos]) || (expr[pos] === '.' && !seenDot))) {
      if (expr[pos] === '.') seenDot = true;
      pos += 1;
    }
    if (start === pos) return null;
    const num = Number(expr.slice(start, pos));
    return Number.isFinite(num) ? num : null;
  }

  const result = parseExpression();
  skipWs();
  if (result === null || pos !== expr.length || !Number.isFinite(result)) {
    return null;
  }
  return Math.round(result * 1e6) / 1e6;
}

function formatConfirmationPrompt(style, actionLabel) {
  if (style === 'tamil') {
    return `${actionLabel} செய்யவா? தயவு செய்து உறுதிப்படுத்தவும் (Confirm செய்யவும்).`;
  }
  if (style === 'tanglish') {
    return `${actionLabel} pannalama? Please confirm pannunga, apram dhaan execute pannuven.`;
  }
  return `Should I ${actionLabel}? Please confirm before I proceed.`;
}

function formatClearedReply(style, beforeCount) {
  if (style === 'tamil') {
    return `உரையாடல் நினைவகம் (${beforeCount} பதிவுகள்) பாதுகாப்பாக அழிக்கப்பட்டது மற்றும் சரிபார்க்கப்பட்டது.`;
  }
  if (style === 'tanglish') {
    return `Conversation memory (${beforeCount} turns) clear pannitten, ippo zero turns irukku — verified!`;
  }
  return `Conversation memory cleared (${beforeCount} turns removed) and verified empty.`;
}

/**
 * Inspect prompt for explicit tool actions or sensitive session mutations.
 * Returns plan trace + optional verified tool context or direct confirmation gate.
 */
export function planAndPrepareAgentExecution({
  prompt,
  detectedStyle = 'english',
  conversationId = null,
  session = null,
  providersStatus = [],
  confirmAction = false,
  useTools = true
} = {}) {
  const clean = String(prompt || '').trim();
  const lower = clean.toLowerCase();

  if (!useTools) {
    return {
      toolUsed: null,
      verified: false,
      requiresConfirmation: false,
      directReply: null,
      toolContext: '',
      plan: [
        { step: 'understand_goal', label: 'Understand user intent', status: 'done' },
        { step: 'stream_ai', label: 'Stream multilingual response', status: 'in_progress' },
        { step: 'verify_output', label: 'Deliver verified answer', status: 'pending' }
      ]
    };
  }

  // 1. Sensitive mutation check: clear/reset conversation memory
  const wantsClearMemory =
    /\b(clear|reset|delete|erase|wipe|azhichu|azhi)\b.*\b(conversation|history|memory|chat|context|turns)\b/i.test(lower) ||
    /\b(conversation|history|memory|chat)\b.*\b(clear|reset|delete|azhi)\b/i.test(lower);

  if (wantsClearMemory) {
    const turnCount = session?.turns?.length || 0;
    if (!confirmAction) {
      return {
        toolUsed: 'clear_conversation',
        verified: false,
        requiresConfirmation: true,
        pendingAction: {
          tool: 'clear_conversation',
          conversationId: conversationId || null,
          turnsToRemove: turnCount
        },
        directReply: formatConfirmationPrompt(detectedStyle, 'clear this conversation history'),
        toolContext: '',
        plan: [
          { step: 'understand_goal', label: 'Detected request to clear conversation memory', status: 'done' },
          { step: 'select_tool', label: 'Select clear_conversation tool', status: 'done' },
          { step: 'await_confirmation', label: 'Require explicit user confirmation before deleting history', status: 'in_progress' }
        ]
      };
    }

    if (session) {
      session.turns = [];
      session.preferredStyle = null;
    }
    const verifiedEmpty = !session || session.turns.length === 0;
    return {
      toolUsed: 'clear_conversation',
      verified: verifiedEmpty,
      requiresConfirmation: false,
      directReply: formatClearedReply(detectedStyle, turnCount),
      toolContext: '',
      plan: [
        { step: 'understand_goal', label: 'Confirmed request to clear conversation memory', status: 'done' },
        { step: 'execute_tool', label: 'Cleared conversation turns', status: 'done' },
        { step: 'verify_result', label: verifiedEmpty ? 'Verified memory is empty' : 'Verification failed', status: verifiedEmpty ? 'done' : 'failed' }
      ]
    };
  }

  // 2. Read-only provider health inspection tool
  const wantsProviderHealth =
    /\b(provider|providers|gemini|groq|sarvam)\b.*\b(status|health|available|working|down|configured)\b/i.test(lower) ||
    /\b(check|show|list)\b.*\b(providers|ai health|provider status)\b/i.test(lower);

  if (wantsProviderHealth && Array.isArray(providersStatus) && providersStatus.length > 0) {
    const summaryLines = providersStatus.map(
      (p) => `${p.name} (${p.model}): configured=${p.configured}, available=${p.available}, status=${p.status}`
    );
    return {
      toolUsed: 'check_provider_health',
      verified: true,
      requiresConfirmation: false,
      directReply: null,
      toolResult: { providers: providersStatus },
      toolContext: `VERIFIED TOOL RESULT (check_provider_health):\n${summaryLines.join('\n')}\nUse only these verified statuses when answering.`,
      plan: [
        { step: 'understand_goal', label: 'Inspect AI provider health', status: 'done' },
        { step: 'execute_tool', label: 'Ran check_provider_health', status: 'done' },
        { step: 'verify_result', label: 'Verified provider status telemetry', status: 'done' },
        { step: 'stream_ai', label: 'Explain verified status clearly', status: 'in_progress' }
      ]
    };
  }

  // 3. Safe math calculator tool for explicit arithmetic questions
  const mathMatch = clean.match(/^(?:calculate|compute|what is|eval(?:uate)?|kootu|hisab)?\s*([\d+\-*/().%\s]{3,60})\??$/i);
  if (mathMatch) {
    const candidateExpr = mathMatch[1].trim();
    if (/[+\-*/%]/.test(candidateExpr) && /\d/.test(candidateExpr)) {
      const value = evaluateArithmeticExpression(candidateExpr);
      if (value !== null) {
        return {
          toolUsed: 'calculate_math',
          verified: true,
          requiresConfirmation: false,
          directReply: null,
          toolResult: { expression: candidateExpr, result: value },
          toolContext: `VERIFIED TOOL RESULT (calculate_math): ${candidateExpr} = ${value}. State this exact verified result clearly.`,
          plan: [
            { step: 'understand_goal', label: 'Evaluate arithmetic expression', status: 'done' },
            { step: 'execute_tool', label: `Evaluated ${candidateExpr}`, status: 'done' },
            { step: 'verify_result', label: `Verified result: ${value}`, status: 'done' },
            { step: 'stream_ai', label: 'Speak concise verified answer', status: 'in_progress' }
          ]
        };
      }
    }
  }

  // 4. Current date/time tool
  const wantsDateTime =
    /\b(what(?:'s| is)? the time|current time|today'?s date|ippo time enna|innaiku date enna)\b/i.test(lower);
  if (wantsDateTime) {
    const now = new Date();
    const ist = now.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'full', timeStyle: 'short' });
    return {
      toolUsed: 'current_datetime',
      verified: true,
      requiresConfirmation: false,
      directReply: null,
      toolResult: { iso: now.toISOString(), ist },
      toolContext: `VERIFIED TOOL RESULT (current_datetime): Asia/Kolkata = ${ist} (ISO: ${now.toISOString()}).`,
      plan: [
        { step: 'understand_goal', label: 'Check current date and time', status: 'done' },
        { step: 'execute_tool', label: 'Read verified system clock (Asia/Kolkata)', status: 'done' },
        { step: 'stream_ai', label: 'Respond in user language', status: 'in_progress' }
      ]
    };
  }

  return {
    toolUsed: null,
    verified: false,
    requiresConfirmation: false,
    directReply: null,
    toolContext: '',
    plan: [
      { step: 'understand_goal', label: 'Understand multilingual intent', status: 'done' },
      { step: 'stream_ai', label: 'Stream answer via active AI provider', status: 'in_progress' },
      { step: 'deliver_answer', label: 'Deliver complete response cleanly', status: 'pending' }
    ]
  };
}

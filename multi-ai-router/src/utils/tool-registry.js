import { z } from 'zod';

/**
 * Safe recursive-descent math parser (no eval/Function).
 */
function evaluateArithmeticExpression(rawExpr) {
  const expr = String(rawExpr || '').trim();
  if (!expr || !/^[\d\s+\-*/().%]+$/.test(expr)) return null;

  let pos = 0;
  const skipWs = () => {
    while (pos < expr.length && /\s/.test(expr[pos])) pos += 1;
  };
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
      } else break;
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
      } else break;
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
  if (result === null || pos !== expr.length || !Number.isFinite(result)) return null;
  return Math.round(result * 1e6) / 1e6;
}

const completedIdempotency = new Map();

export const ROUTER_TOOL_REGISTRY = {
  check_provider_health: {
    name: 'check_provider_health',
    description: 'Inspect configured AI provider health, availability, cooldown state, and model names.',
    permission: 'read',
    allowedRoles: ['user', 'owner', 'admin'],
    requiresConfirmation: false,
    schema: z.object({}).strict(),
    inputSchemaSummary: { type: 'object', properties: {}, required: [] },
    execute: (_args, ctx) => ({
      providers: ctx.providersStatus || []
    })
  },
  calculate_math: {
    name: 'calculate_math',
    description: 'Safely evaluate arithmetic expressions (+, -, *, /, %, parentheses) without eval.',
    permission: 'read',
    allowedRoles: ['user', 'owner', 'admin'],
    requiresConfirmation: false,
    schema: z
      .object({
        expression: z.string().trim().min(1).max(120)
      })
      .strict(),
    inputSchemaSummary: { type: 'object', properties: { expression: { type: 'string' } }, required: ['expression'] },
    execute: ({ expression }) => {
      const val = evaluateArithmeticExpression(expression);
      if (val === null) {
        const err = new Error(`Invalid or unsafe mathematical expression: ${expression}`);
        err.statusCode = 400;
        throw err;
      }
      return { expression, result: val };
    }
  },
  current_datetime: {
    name: 'current_datetime',
    description: 'Return verified Asia/Kolkata local time and UTC ISO timestamp.',
    permission: 'read',
    allowedRoles: ['user', 'owner', 'admin'],
    requiresConfirmation: false,
    schema: z.object({}).strict(),
    inputSchemaSummary: { type: 'object', properties: {}, required: [] },
    execute: () => {
      const now = new Date();
      return {
        iso: now.toISOString(),
        ist: now.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'full', timeStyle: 'short' })
      };
    }
  },
  get_conversation_context: {
    name: 'get_conversation_context',
    description: 'Retrieve the active conversation turn count and preferred language style.',
    permission: 'read',
    allowedRoles: ['user', 'owner', 'admin'],
    requiresConfirmation: false,
    schema: z.object({}).strict(),
    inputSchemaSummary: { type: 'object', properties: {}, required: [] },
    execute: (_args, ctx) => ({
      conversationId: ctx.conversationId || null,
      preferredStyle: ctx.session?.preferredStyle || null,
      turnCount: ctx.session?.turns?.length || 0
    })
  },
  summarize_document_text: {
    name: 'summarize_document_text',
    description: 'Compute deterministic statistics (word count, line count, character count) on supplied text.',
    permission: 'read',
    allowedRoles: ['user', 'owner', 'admin'],
    requiresConfirmation: false,
    schema: z
      .object({
        text: z.string().trim().min(1).max(20000)
      })
      .strict(),
    inputSchemaSummary: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] },
    execute: ({ text }) => {
      const lines = text.split(/\r?\n/).filter(Boolean);
      const words = text.trim().split(/\s+/).filter(Boolean);
      return {
        characters: text.length,
        words: words.length,
        lines: lines.length,
        preview: text.slice(0, 140)
      };
    }
  },
  clear_conversation: {
    name: 'clear_conversation',
    description: 'Permanently clear conversation history turns for the active conversation session.',
    permission: 'session_write',
    allowedRoles: ['owner', 'admin', 'user'],
    requiresConfirmation: true,
    schema: z.object({}).strict(),
    inputSchemaSummary: { type: 'object', properties: {}, required: [] },
    execute: (_args, ctx) => {
      const before = ctx.session?.turns?.length || 0;
      if (ctx.session) {
        ctx.session.turns = [];
        ctx.session.preferredStyle = null;
      }
      const after = ctx.session?.turns?.length || 0;
      return {
        clearedTurns: before,
        remainingTurns: after,
        verified: after === 0
      };
    }
  }
};

export function listRouterTools(userRole = 'user') {
  return Object.values(ROUTER_TOOL_REGISTRY).map((tool) => ({
    name: tool.name,
    description: tool.description,
    permission: tool.permission,
    allowedRoles: tool.allowedRoles,
    requiresConfirmation: tool.requiresConfirmation,
    inputSchema: tool.inputSchemaSummary,
    permitted: tool.allowedRoles.includes(userRole)
  }));
}

export function executeRegisteredRouterTool({
  toolName,
  argumentsObj = {},
  user = { role: 'user', username: 'anonymous' },
  confirmed = false,
  idempotencyKey = null,
  context = {}
} = {}) {
  const tool = ROUTER_TOOL_REGISTRY[toolName];
  if (!tool) {
    const err = new Error(`Unknown or unpermitted tool: ${toolName}`);
    err.statusCode = 404;
    err.code = 'UNKNOWN_TOOL';
    throw err;
  }

  const role = user?.role || 'guest';
  if (!tool.allowedRoles.includes(role)) {
    const err = new Error(`Role '${role}' is not authorized to execute '${toolName}'.`);
    err.statusCode = 403;
    err.code = 'FORBIDDEN_TOOL';
    throw err;
  }

  const parsed = tool.schema.safeParse(argumentsObj ?? {});
  if (!parsed.success) {
    const err = new Error(`Invalid arguments for tool '${toolName}': ${parsed.error.issues.map((i) => i.message).join('; ')}`);
    err.statusCode = 400;
    err.code = 'INVALID_TOOL_ARGUMENTS';
    throw err;
  }

  if (tool.requiresConfirmation && !confirmed) {
    return {
      ok: false,
      status: 'confirmation_required',
      tool: toolName,
      requiresConfirmation: true,
      proposedAction: parsed.data,
      verified: false
    };
  }

  if (tool.requiresConfirmation && idempotencyKey) {
    const cacheKey = `${toolName}:${idempotencyKey}`;
    if (completedIdempotency.has(cacheKey)) {
      return {
        ok: true,
        status: 'duplicate_prevented',
        duplicate: true,
        tool: toolName,
        verified: true,
        result: completedIdempotency.get(cacheKey)
      };
    }
  }

  const result = tool.execute(parsed.data, context);
  if (tool.requiresConfirmation && idempotencyKey) {
    if (completedIdempotency.size > 500) {
      completedIdempotency.delete(completedIdempotency.keys().next().value);
    }
    completedIdempotency.set(`${toolName}:${idempotencyKey}`, result);
  }

  return {
    ok: true,
    status: 'executed',
    duplicate: false,
    tool: toolName,
    verified: true,
    result
  };
}

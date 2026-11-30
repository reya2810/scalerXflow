import dotenv from 'dotenv';
import { z } from 'zod';
import { ConfigurationError } from '../utils/errors.js';

const envSchema = z.object({
  NODE_ENV: z.string().default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),

  REQUEST_TIMEOUT_MS: z.coerce.number().int().min(100).max(300000).default(30000),
  MAX_PROMPT_LENGTH: z.coerce.number().int().min(100).max(200000).default(20000),
  PROVIDER_COOLDOWN_MS: z.coerce.number().int().min(0).max(600000).default(15000),
  PROVIDER_RETRY_COUNT: z.coerce.number().int().min(0).max(3).default(0),

  RATE_LIMIT_WINDOW_MS: z.coerce.number().int().min(1000).max(3600000).default(60000),
  RATE_LIMIT_MAX: z.coerce.number().int().min(1).max(10000).default(60),

  GEMINI_API_KEY: z.string().optional().default(''),
  GROQ_API_KEY: z.string().optional().default(''),
  SARVAM_API_KEY: z.string().optional().default(''),

  GEMINI_MODEL: z.string().optional().default('gemini-2.5-flash'),
  GROQ_MODEL: z.string().optional().default('llama-3.3-70b-versatile'),
  SARVAM_MODEL: z.string().optional().default('sarvam-105b')
});

/**
 * Load and validate configuration from process environment (plus optional .env file).
 * Never logs or exposes raw API key values on inspection helpers.
 */
export function loadConfig({ env = null, loadDotenv = true, envPath = undefined } = {}) {
  if (loadDotenv && !env) {
    dotenv.config(envPath ? { path: envPath } : undefined);
  }

  const source = env || process.env;
  const parsed = envSchema.safeParse({
    NODE_ENV: source.NODE_ENV || undefined,
    PORT: source.PORT || undefined,
    LOG_LEVEL: source.LOG_LEVEL || undefined,
    REQUEST_TIMEOUT_MS: source.REQUEST_TIMEOUT_MS || undefined,
    MAX_PROMPT_LENGTH: source.MAX_PROMPT_LENGTH || undefined,
    PROVIDER_COOLDOWN_MS: source.PROVIDER_COOLDOWN_MS !== undefined && source.PROVIDER_COOLDOWN_MS !== '' ? source.PROVIDER_COOLDOWN_MS : undefined,
    PROVIDER_RETRY_COUNT: source.PROVIDER_RETRY_COUNT !== undefined && source.PROVIDER_RETRY_COUNT !== '' ? source.PROVIDER_RETRY_COUNT : undefined,
    RATE_LIMIT_WINDOW_MS: source.RATE_LIMIT_WINDOW_MS || undefined,
    RATE_LIMIT_MAX: source.RATE_LIMIT_MAX || undefined,
    GEMINI_API_KEY: (source.GEMINI_API_KEY || '').trim(),
    GROQ_API_KEY: (source.GROQ_API_KEY || '').trim(),
    SARVAM_API_KEY: (source.SARVAM_API_KEY || '').trim(),
    GEMINI_MODEL: (source.GEMINI_MODEL || '').trim() || 'gemini-2.5-flash',
    GROQ_MODEL: (source.GROQ_MODEL || '').trim() || 'llama-3.3-70b-versatile',
    SARVAM_MODEL: (source.SARVAM_MODEL || '').trim() || 'sarvam-105b'
  });

  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new ConfigurationError(`Invalid environment configuration: ${issues}`);
  }

  const cfg = parsed.data;
  const hasAnyProvider = Boolean(cfg.GEMINI_API_KEY || cfg.GROQ_API_KEY || cfg.SARVAM_API_KEY);
  if (!hasAnyProvider) {
    throw new ConfigurationError(
      'No AI provider API keys configured. Set at least one of GEMINI_API_KEY, GROQ_API_KEY, or SARVAM_API_KEY in .env or process environment.'
    );
  }

  return Object.freeze({
    ...cfg,
    providers: {
      gemini: { name: 'gemini', configured: Boolean(cfg.GEMINI_API_KEY), model: cfg.GEMINI_MODEL },
      groq: { name: 'groq', configured: Boolean(cfg.GROQ_API_KEY), model: cfg.GROQ_MODEL },
      sarvam: { name: 'sarvam', configured: Boolean(cfg.SARVAM_API_KEY), model: cfg.SARVAM_MODEL }
    }
  });
}

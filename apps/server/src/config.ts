// All settings come from the environment. See .env.example.

const num = (name: string, fallback: number) => {
  const v = Number(process.env[name])
  return Number.isFinite(v) && v > 0 ? v : fallback
}

const extraHeaders = (): Record<string, string> => {
  const raw = process.env.OPENAI_EXTRA_HEADERS
  if (!raw) return {}
  try {
    return JSON.parse(raw)
  } catch {
    throw new Error('OPENAI_EXTRA_HEADERS must be a JSON object')
  }
}

export const config = {
  port: num('PORT', 3000),
  dataDir: process.env.DATA_DIR ?? './data',
  webDir: process.env.WEB_DIR ?? '../web/public',
  sandboxUrl: process.env.SANDBOX_URL ?? 'http://sandbox:7070',
  controlToken: process.env.CONTROL_TOKEN ?? '',
  adminToken: process.env.ADMIN_TOKEN ?? '',

  // Model. "openai" uses the Responses API computer tool. "mock" moves the
  // mouse around without any model, for testing the rest of the system.
  agentMode: (process.env.AGENT_MODE ?? 'openai') as 'openai' | 'mock',
  openai: {
    apiKey: process.env.OPENAI_API_KEY ?? '',
    baseURL: process.env.OPENAI_BASE_URL || undefined,
    headers: extraHeaders(),
    model: process.env.OPENAI_MODEL ?? 'gpt-6.1-terra',
    moderationModel: process.env.MODERATION_MODEL ?? 'omni-moderation-latest',
    reasoningSummary: process.env.AGENT_REASONING_SUMMARY ?? '', // "auto" to show thoughts
    // none | low | medium | high. Lower is faster per move; "low" keeps rounds snappy
    reasoningEffort: process.env.AGENT_REASONING_EFFORT ?? 'low',
    // "priority" (fast mode) cuts model latency by about a third, at a per-token premium
    serviceTier: process.env.OPENAI_SERVICE_TIER ?? '',
  },
  moderation: (process.env.MODERATION ?? 'on') as 'on' | 'off',

  // Round tuning
  voteSeconds: num('VOTE_SECONDS', 60),
  cooldownSeconds: num('COOLDOWN_SECONDS', 6),
  agentMaxSteps: num('AGENT_MAX_STEPS', 60),
  agentMaxSeconds: num('AGENT_MAX_SECONDS', 180),
  // If nobody suggests anything for this long while people are watching, the AI picks
  autoPickSeconds: num('AUTOPICK_SECONDS', 45),

  // Per viewer limits
  suggestionsPerMinute: num('SUGGESTIONS_PER_MINUTE', 3),
  maxSuggestionLength: 140,
  maxSuggestionsPerRound: num('MAX_SUGGESTIONS_PER_ROUND', 50),

  // Spend cap: rounds pause for the rest of the UTC day once model spend passes this
  dailyBudgetUsd: num('DAILY_BUDGET_USD', 5),
  priceInPerM: num('PRICE_IN_PER_M', 1), // gpt-6.1-terra list prices
  priceOutPerM: num('PRICE_OUT_PER_M', 5),
  priceTierMultiplier: num('PRICE_TIER_MULTIPLIER', 2), // applied when serviceTier is set; check current pricing

  // The shared computer's screen (must match the desktop's Xvfb size)
  screenW: num('SCREEN_W', 1440),
  screenH: num('SCREEN_H', 900),

  // Viewer video: H.264 at this frame rate and quality (lower CRF = sharper, more bytes)
  fps: num('FPS', 15),
  videoCrf: num('VIDEO_CRF', 22),
  // JPEG fallback for browsers without WebCodecs, and share images
  jpegFps: num('JPEG_FPS', 2),
  frameWidth: num('FRAME_WIDTH', 1280),
  frameQuality: num('FRAME_QUALITY', 72),
}

export type Config = typeof config

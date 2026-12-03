import { assistantBudgetUsd } from "../../billing/entitlements";
/** Assistant settings, all from the environment (Railway → web → Variables). Nothing here is a secret default. */
const num = (v: string | undefined, fallback: number) => {
  const n = Number(v);
  return v != null && v.trim() !== "" && Number.isFinite(n) && n >= 0
    ? n
    : fallback;
};

export function assistantConfig(env: NodeJS.ProcessEnv = process.env) {
  return {
    apiKey: env.ANTHROPIC_API_KEY?.trim() || null,
    baseUrl: (
      env.ANTHROPIC_BASE_URL?.trim() || "https://api.anthropic.com"
    ).replace(/\/+$/, ""),
    model: env.ASSISTANT_MODEL?.trim() || "claude-sonnet-5-5",
    /** App-side monthly stop (USD, estimated from token counts). The Anthropic Console limit is the hard stop. */
    monthlyBudgetUsd: num(env.ASSISTANT_MONTHLY_BUDGET_USD, 50),
    /** USD per million tokens, used only for the estimate. */
    priceInPerMTok: num(env.ASSISTANT_PRICE_IN_PER_MTOK, 3),
    priceOutPerMTok: num(env.ASSISTANT_PRICE_OUT_PER_MTOK, 15),
    /** Cached input is billed at a fraction of the input price: writes cost more, reads far less. */
    cacheWriteMultiplier: num(env.ASSISTANT_CACHE_WRITE_MULTIPLIER, 1.25),
    cacheReadMultiplier: num(env.ASSISTANT_CACHE_READ_MULTIPLIER, 0.1),
    /** Who may use the assistant on a single-company server. Ignored where company plans apply (see mayUseAssistant). */
    userIds: (env.ASSISTANT_USER_IDS ?? "1")
      .split(",")
      .map(s => Number(s.trim()))
      .filter(n => Number.isInteger(n) && n > 0),
    /**
     * Web search for questions the app and general knowledge cannot answer (weather, current codes, suppliers).
     * On unless ASSISTANT_WEB_SEARCH=false. Each search is billed by the provider (webSearchPriceUsd is the estimate).
     */
    webSearch:
      (env.ASSISTANT_WEB_SEARCH ?? "true").trim().toLowerCase() !== "false",
    webSearchMaxUses: Math.min(
      10,
      Math.max(1, Math.round(num(env.ASSISTANT_WEB_SEARCH_MAX_USES, 4)))
    ),
    webSearchPriceUsd: num(env.ASSISTANT_WEB_SEARCH_PRICE_USD, 0.01),
    maxToolRounds: 14,
    maxOutputTokens: 4096,
  };
}
export type AssistantConfig = ReturnType<typeof assistantConfig> & {
  /** True when the monthly stop comes from the company's plan, not the server-wide setting. */
  budgetFromPlan?: boolean;
};

/**
 * On a multi-company server each company gets its plan's monthly stop instead of the one
 * server-wide figure. Spend is already recorded in the company's own database, so the meter and
 * the stop are both per company.
 */
export function withCompanyBudget(c: AssistantConfig): AssistantConfig {
  const budget = assistantBudgetUsd();
  return budget === null
    ? c
    : { ...c, monthlyBudgetUsd: budget, budgetFromPlan: true };
}

export type Usage = {
  input_tokens: number;
  output_tokens: number;
  cache_creation_input_tokens?: number | null;
  cache_read_input_tokens?: number | null;
  server_tool_use?: { web_search_requests?: number | null } | null;
};

/** Everything sent as input, cached or not. */
export const totalInputTokens = (u: Usage) =>
  u.input_tokens +
  (u.cache_creation_input_tokens ?? 0) +
  (u.cache_read_input_tokens ?? 0);

/** Estimated cost of one API call: uncached input, cache writes and reads at their own rates, output, web searches. */
export function estimateUsageCostUsd(c: AssistantConfig, u: Usage) {
  const input =
    u.input_tokens +
    (u.cache_creation_input_tokens ?? 0) * c.cacheWriteMultiplier +
    (u.cache_read_input_tokens ?? 0) * c.cacheReadMultiplier;
  const tokens =
    (input * c.priceInPerMTok + u.output_tokens * c.priceOutPerMTok) /
    1_000_000;
  const searches =
    (u.server_tool_use?.web_search_requests ?? 0) * c.webSearchPriceUsd;
  return Math.round((tokens + searches) * 1e6) / 1e6;
}

export const estimateCostUsd = (
  c: AssistantConfig,
  inputTokens: number,
  outputTokens: number
) =>
  estimateUsageCostUsd(c, {
    input_tokens: inputTokens,
    output_tokens: outputTokens,
  });

// USD per 1M tokens. Verify against Google's live pricing page before deploy;
// override without a code change via PRICES_JSON='{"model":{"in":0.1,"out":0.4}}'.
const PRICES: Record<string, { in: number; out: number }> = {
  "gemini-3.1-flash-lite": { in: 0.25, out: 1.5 },
  "gemini-embedding-001": { in: 0.15, out: 0 },
  fake: { in: 0, out: 0 },
};
// Unknown models are charged at a deliberately high rate so a config typo
// over-reports cost rather than hiding it.
const UNKNOWN = { in: 0.5, out: 3 };

function prices(): Record<string, { in: number; out: number }> {
  const raw = process.env.PRICES_JSON;
  return raw ? { ...PRICES, ...(JSON.parse(raw) as typeof PRICES) } : PRICES;
}

export function costUsd(model: string, inputTokens: number, outputTokens: number): number {
  const p = prices()[model] ?? UNKNOWN;
  return (inputTokens * p.in + outputTokens * p.out) / 1_000_000;
}

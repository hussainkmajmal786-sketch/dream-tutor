export type QueueResult = { id: string; ok: boolean; error?: string };

type Options = {
  concurrency?: number;
  retries?: number;
  /** Backoff before retry n (1-based). Default 1s, 2s, 4s… — gentle on flaky mobile data. */
  delayMs?: (attempt: number) => number;
  onSettled?: (result: QueueResult) => void;
};

/**
 * Uploads items independently: each one retries on its own and one failure never
 * blocks or loses the others. Results come back in input order.
 */
export async function runUploadQueue(
  ids: string[],
  worker: (id: string) => Promise<void>,
  { concurrency = 2, retries = 2, delayMs = (n) => 1000 * 2 ** (n - 1), onSettled }: Options = {},
): Promise<QueueResult[]> {
  const results: QueueResult[] = new Array(ids.length);
  let next = 0;

  async function runOne(id: string): Promise<QueueResult> {
    for (let attempt = 0; ; attempt++) {
      try {
        await worker(id);
        return { id, ok: true };
      } catch (e) {
        if (attempt >= retries) return { id, ok: false, error: e instanceof Error ? e.message : String(e) };
        const wait = delayMs(attempt + 1);
        if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      }
    }
  }

  async function lane() {
    while (next < ids.length) {
      const i = next++;
      results[i] = await runOne(ids[i]);
      onSettled?.(results[i]);
    }
  }

  await Promise.all(Array.from({ length: Math.min(concurrency, ids.length) }, lane));
  return results;
}

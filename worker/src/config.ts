export type WorkerConfig = {
  workerId: string;
  concurrency: number;
  pollMs: number;
  maxAttempts: number;
  /** Vision (OCR) pages per student per IST day — the main cost lever (design §4). */
  ocrPagesPerDay: number;
  /** Minimum cosine similarity for a chunk to count as "about" a syllabus topic. */
  topicMinScore: number;
};

const num = (v: string | undefined, d: number) => (v && Number.isFinite(Number(v)) ? Number(v) : d);

export function loadConfig(env = process.env): WorkerConfig {
  return {
    workerId: env.WORKER_ID ?? `worker-${process.pid}`,
    concurrency: num(env.CONCURRENCY, 2),
    pollMs: num(env.POLL_MS, 5000),
    maxAttempts: num(env.MAX_ATTEMPTS, 5),
    ocrPagesPerDay: num(env.OCR_PAGES_PER_DAY, 60),
    topicMinScore: num(env.TOPIC_MIN_SCORE, 0.55),
  };
}

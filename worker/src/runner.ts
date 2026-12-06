import type { Pool } from "pg";
import type { Embedder, Ocr } from "./ai/types";
import type { WorkerConfig } from "./config";
import type { Log } from "./log";
import type { Storage } from "./storage";

export type Deps = {
  db: Pool;
  storage: Storage;
  ocr: Ocr;
  embedder: Embedder;
  config: WorkerConfig;
  now: () => Date;
  log: Log;
};

export type Job = { id: number; kind: string; payload: Record<string, unknown>; attempts: number };

export type Handler = {
  run: (deps: Deps, job: Job) => Promise<void>;
  /** Called once when the job will not be retried again. */
  onGiveUp?: (deps: Deps, job: Job, err: unknown) => Promise<void>;
};

const isTransient = (e: unknown) => (e as { transient?: boolean })?.transient === true;

/** Retry delay after the given attempt: 1, 4, 16, 64 minutes. */
export const backoffMinutes = (attempt: number) => 4 ** Math.max(0, attempt - 1);

/** Claims up to `concurrency` due jobs, runs them, and records the outcome. Returns how many ran. */
export async function runOnce(deps: Deps, handlers: Record<string, Handler>): Promise<number> {
  const { rows } = await deps.db.query<Job>("select id, kind, payload, attempts from claim_jobs($1, $2)", [
    deps.config.workerId,
    deps.config.concurrency,
  ]);

  await Promise.all(
    rows.map(async (job) => {
      const handler = handlers[job.kind];
      const started = Date.now();
      try {
        if (!handler) throw Object.assign(new Error(`Unknown job kind: ${job.kind}`), { transient: false });
        await handler.run(deps, job);
        await deps.db.query(
          "update jobs set status = 'done', finished_at = now(), locked_by = null, last_error = null where id = $1",
          [job.id],
        );
        deps.log("info", "job done", { job: job.id, kind: job.kind, ms: Date.now() - started });
      } catch (err) {
        const message = (err as Error)?.message ?? String(err);
        const retry = isTransient(err) && job.attempts < deps.config.maxAttempts;
        if (retry) {
          await deps.db.query(
            `update jobs set status = 'queued', locked_by = null, last_error = $2,
               run_after = now() + make_interval(mins => $3) where id = $1`,
            [job.id, message, backoffMinutes(job.attempts)],
          );
          deps.log("warn", "job will retry", { job: job.id, kind: job.kind, attempt: job.attempts, error: message });
        } else {
          await deps.db.query(
            "update jobs set status = 'failed', finished_at = now(), locked_by = null, last_error = $2 where id = $1",
            [job.id, message],
          );
          deps.log("error", "job failed", { job: job.id, kind: job.kind, attempt: job.attempts, error: message });
          await handler?.onGiveUp?.(deps, job, err).catch((e) =>
            deps.log("error", "onGiveUp failed", { job: job.id, error: String(e) }),
          );
        }
      }
    }),
  );
  return rows.length;
}

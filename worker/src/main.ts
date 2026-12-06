// Dream Tutor worker: takes jobs from Postgres and runs them, 24×7.
//   tsx worker/src/main.ts          poll forever (Render background worker)
//   tsx worker/src/main.ts --once   drain due jobs, then exit (tests, cron, local dev)
import { Pool } from "pg";
import { loadConfig } from "./config";
import { handlers } from "./jobs";
import { jsonLog } from "./log";
import { makeProviders } from "./providers";
import { runOnce, type Deps } from "./runner";
import { SupabaseStorage } from "./storage";

function need(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`Missing env ${name}`);
  return v;
}

async function main() {
  const config = loadConfig();
  const db = new Pool({ connectionString: need("DATABASE_URL"), max: config.concurrency + 2 });
  const deps: Deps = {
    db,
    storage: new SupabaseStorage(need("SUPABASE_URL"), need("SUPABASE_SERVICE_ROLE_KEY")),
    ...makeProviders(),
    config,
    now: () => new Date(),
    log: jsonLog,
  };
  const once = process.argv.includes("--once");
  let stopping = false;
  for (const sig of ["SIGTERM", "SIGINT"] as const) {
    process.on(sig, () => {
      jsonLog("info", "stopping after current jobs", { sig });
      stopping = true;
    });
  }

  jsonLog("info", "worker started", { worker: config.workerId, once, provider: process.env.AI_PROVIDER ?? "gemini" });
  while (!stopping) {
    let ran = 0;
    try {
      ran = await runOnce(deps, handlers);
    } catch (e) {
      jsonLog("error", "poll failed", { error: String(e) }); // e.g. DB restart: keep going
    }
    if (once && ran === 0) break;
    if (ran === 0) await new Promise((r) => setTimeout(r, config.pollMs));
  }
  await db.end();
  jsonLog("info", "worker stopped");
}

main().catch((e) => {
  jsonLog("error", "worker crashed", { error: String(e) });
  process.exit(1);
});

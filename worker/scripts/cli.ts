import { Pool } from "pg";

export function need(name: string): string {
  const v = process.env[name];
  if (!v) {
    console.error(`${name} is not set`);
    process.exit(2);
  }
  return v;
}

export async function withPool<T>(fn: (db: Pool) => Promise<T>): Promise<T> {
  const db = new Pool({ connectionString: need("DATABASE_URL"), max: 2 });
  try {
    return await fn(db);
  } finally {
    await db.end();
  }
}

export function flag(args: string[], name: string): string | undefined {
  const i = args.indexOf(`--${name}`);
  if (i < 0) return undefined;
  const v = args[i + 1];
  args.splice(i, 2);
  return v;
}

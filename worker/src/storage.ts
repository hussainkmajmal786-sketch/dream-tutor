import { createClient } from "@supabase/supabase-js";
import { PermanentError, TransientError } from "./ai/types";

export interface Storage {
  download(path: string): Promise<Buffer>;
}

/** Reads from the private "notes" bucket with the service key (worker only). */
export class SupabaseStorage implements Storage {
  private readonly client;
  constructor(url: string, serviceKey: string) {
    this.client = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  }
  async download(path: string): Promise<Buffer> {
    const { data, error } = await this.client.storage.from("notes").download(path);
    if (error || !data) {
      const status = (error as { status?: number; statusCode?: string } | null)?.status;
      if (status === 404 || /not.?found/i.test(error?.message ?? "")) {
        throw new PermanentError("The uploaded file is missing. Upload it again.");
      }
      throw new TransientError(`Storage download failed: ${error?.message ?? "no data"}`);
    }
    return Buffer.from(await data.arrayBuffer());
  }
}

/** In-memory storage for tests and offline dev. */
export class MemoryStorage implements Storage {
  private readonly files = new Map<string, Buffer>();
  put(path: string, data: Buffer) {
    this.files.set(path, data);
  }
  async download(path: string): Promise<Buffer> {
    const f = this.files.get(path);
    if (!f) throw new PermanentError("The uploaded file is missing. Upload it again.");
    return f;
  }
}

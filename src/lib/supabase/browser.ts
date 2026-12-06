import { createBrowserClient } from "@supabase/ssr";
import { publicEnv } from "@/lib/env";

let client: ReturnType<typeof createBrowserClient> | undefined;

/** Browser client (used for direct-to-storage uploads; RLS applies). */
export function createClient() {
  if (!client) {
    const { supabaseUrl, supabaseAnonKey } = publicEnv();
    client = createBrowserClient(supabaseUrl, supabaseAnonKey);
  }
  return client;
}

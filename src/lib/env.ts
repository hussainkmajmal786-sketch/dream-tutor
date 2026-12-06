// NEXT_PUBLIC_* values must be referenced literally so Next.js can inline them
// into the browser bundle; do not refactor into a dynamic process.env[key] lookup.
export function publicEnv(): { supabaseUrl: string; supabaseAnonKey: string } {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!supabaseUrl) throw new Error("Missing env NEXT_PUBLIC_SUPABASE_URL (see .env.example)");
  if (!supabaseAnonKey) throw new Error("Missing env NEXT_PUBLIC_SUPABASE_ANON_KEY (see .env.example)");
  return { supabaseUrl, supabaseAnonKey };
}

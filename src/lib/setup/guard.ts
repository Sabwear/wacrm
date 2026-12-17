export function getCloudflareContextEnv():
  | Record<string, unknown>
  | undefined {
  const ctx = (
    globalThis as Record<
      symbol,
      { env?: Record<string, unknown> } | undefined
    >
  )[Symbol.for("__cloudflare-context__")];
  return ctx?.env;
}

export function readSetupEnv(key: string): string {
  const cfVal = getCloudflareContextEnv()?.[key];
  if (typeof cfVal === "string" && cfVal.trim()) {
    return cfVal.trim();
  }
  const procVal = process.env[key];
  if (typeof procVal === "string" && procVal.trim()) {
    return procVal.trim();
  }
  return "";
}

export function getConfiguredSupabaseCredentials(): {
  url: string;
  anonKey: string;
} {
  const url = (
    process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() ||
    readSetupEnv("NEXT_PUBLIC_SUPABASE_URL")
  ).replace(/\/+$/, "");
  const anonKey =
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim() ||
    readSetupEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY");
  return { url, anonKey };
}

export function isSetupCompleted(): boolean {
  const { url, anonKey } = getConfiguredSupabaseCredentials();
  return Boolean(url && anonKey);
}

/**
 * Checks whether the configured Supabase project is missing the core
 * `public.profiles` table (PostgREST PGRST205 / 42P01). Only returns true when
 * Supabase explicitly confirms the table is missing so transient network
 * blips never reopen setup routes unexpectedly.
 */
export async function isDatabaseMissing(
  overrideUrl?: string,
  overrideKey?: string,
): Promise<boolean> {
  const creds = getConfiguredSupabaseCredentials();
  const url = (overrideUrl ?? creds.url).trim().replace(/\/+$/, "");
  const key = (
    overrideKey ??
    (process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() ||
      readSetupEnv("SUPABASE_SERVICE_ROLE_KEY") ||
      creds.anonKey)
  ).trim();

  if (!url || !key) return true;

  try {
    const res = await fetch(`${url}/rest/v1/profiles?select=id&limit=1`, {
      method: "GET",
      headers: {
        apikey: key,
        Authorization: `Bearer ${key}`,
      },
      signal: AbortSignal.timeout(3000),
    });

    if (res.ok) return false;

    const text = await res.text();
    if (/PGRST205|42P01|Could not find the table|does not exist/i.test(text)) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export async function isMigrationSetupAllowed(): Promise<boolean> {
  if (!isSetupCompleted()) return true;
  return isDatabaseMissing();
}

export const ALLOWED_SETUP_ENV_KEYS = new Set([
  "NEXT_PUBLIC_SUPABASE_URL",
  "NEXT_PUBLIC_SUPABASE_ANON_KEY",
  "SUPABASE_SERVICE_ROLE_KEY",
  "ENCRYPTION_KEY",
  "AUTOMATION_CRON_SECRET",
  "META_APP_SECRET",
  "NEXT_PUBLIC_SITE_URL",
]);

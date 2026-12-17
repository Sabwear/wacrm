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

export function isSetupCompleted(): boolean {
  const url =
    process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() ||
    readSetupEnv("NEXT_PUBLIC_SUPABASE_URL");
  const anonKey =
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim() ||
    readSetupEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY");
  return Boolean(url && anonKey);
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

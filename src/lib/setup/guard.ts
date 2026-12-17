export function isSetupCompleted(): boolean {
  return Boolean(
    process.env["NEXT_PUBLIC_SUPABASE_URL"]?.trim() &&
      process.env["NEXT_PUBLIC_SUPABASE_ANON_KEY"]?.trim(),
  );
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

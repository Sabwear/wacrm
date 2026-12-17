import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { SetupGuide } from "@/components/setup/setup-guide";
import type { SetupStatus } from "@/lib/setup/env-bundle";
import { isDatabaseMissing, readSetupEnv } from "@/lib/setup/guard";
import { BUNDLED_MIGRATIONS } from "@/lib/setup/migrations.generated";

function randomHex(bytes: number): string {
  const arr = new Uint8Array(bytes);
  crypto.getRandomValues(arr);
  return Array.from(arr, (b) => b.toString(16).padStart(2, "0")).join("");
}

export default async function SetupPage() {
  await connection();

  const supabaseUrlVal =
    process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() ||
    readSetupEnv("NEXT_PUBLIC_SUPABASE_URL");
  const supabaseAnonVal =
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim() ||
    readSetupEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY");
  const siteUrlVal =
    process.env.NEXT_PUBLIC_SITE_URL?.trim() ||
    readSetupEnv("NEXT_PUBLIC_SITE_URL");

  const status: SetupStatus = {
    supabaseUrl: Boolean(supabaseUrlVal),
    supabaseAnonKey: Boolean(supabaseAnonVal),
    supabaseServiceRoleKey: Boolean(
      process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() ||
        readSetupEnv("SUPABASE_SERVICE_ROLE_KEY"),
    ),
    encryptionKey: Boolean(
      process.env.ENCRYPTION_KEY?.trim() ||
        process.env.ENCRYPTION_KEYS?.trim() ||
        readSetupEnv("ENCRYPTION_KEY") ||
        readSetupEnv("ENCRYPTION_KEYS"),
    ),
    metaAppSecret: Boolean(
      process.env.META_APP_SECRET?.trim() || readSetupEnv("META_APP_SECRET"),
    ),
    cronSecret: Boolean(
      process.env.AUTOMATION_CRON_SECRET?.trim() ||
        readSetupEnv("AUTOMATION_CRON_SECRET"),
    ),
    siteUrl: Boolean(siteUrlVal),
  };

  const dbMissing =
    status.supabaseUrl && status.supabaseAnonKey
      ? await isDatabaseMissing(supabaseUrlVal, supabaseAnonVal)
      : true;

  if (status.supabaseUrl && status.supabaseAnonKey && !dbMissing) {
    redirect("/login");
  }

  const reqHeaders = await headers();
  const host = reqHeaders.get("x-forwarded-host") ?? reqHeaders.get("host");
  const proto =
    reqHeaders.get("x-forwarded-proto") ??
    (host?.startsWith("localhost") || host?.startsWith("127.0.0.1")
      ? "http"
      : "https");
  const defaultSiteUrl = siteUrlVal || (host ? `${proto}://${host}` : "");

  return (
    <SetupGuide
      status={status}
      dbMissing={dbMissing}
      migrationCount={BUNDLED_MIGRATIONS.length}
      defaults={{
        supabaseUrl: supabaseUrlVal,
        supabaseAnonKey: supabaseAnonVal,
        encryptionKey: randomHex(32),
        cronSecret: randomHex(32),
        siteUrl: defaultSiteUrl,
      }}
    />
  );
}

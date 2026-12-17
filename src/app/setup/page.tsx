import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { SetupGuide } from "@/components/setup/setup-guide";
import type { SetupStatus } from "@/lib/setup/env-bundle";
import { BUNDLED_MIGRATIONS } from "@/lib/setup/migrations.generated";

function randomHex(bytes: number): string {
  const arr = new Uint8Array(bytes);
  crypto.getRandomValues(arr);
  return Array.from(arr, (b) => b.toString(16).padStart(2, "0")).join("");
}

export default async function SetupPage() {
  await connection();

  const status: SetupStatus = {
    supabaseUrl: Boolean(process.env["NEXT_PUBLIC_SUPABASE_URL"]?.trim()),
    supabaseAnonKey: Boolean(process.env["NEXT_PUBLIC_SUPABASE_ANON_KEY"]?.trim()),
    supabaseServiceRoleKey: Boolean(
      process.env["SUPABASE_SERVICE_ROLE_KEY"]?.trim(),
    ),
    encryptionKey: Boolean(
      process.env["ENCRYPTION_KEY"]?.trim() ||
        process.env["ENCRYPTION_KEYS"]?.trim(),
    ),
    metaAppSecret: Boolean(process.env["META_APP_SECRET"]?.trim()),
    cronSecret: Boolean(process.env["AUTOMATION_CRON_SECRET"]?.trim()),
    siteUrl: Boolean(process.env["NEXT_PUBLIC_SITE_URL"]?.trim()),
  };

  if (status.supabaseUrl && status.supabaseAnonKey) {
    redirect("/login");
  }

  const reqHeaders = await headers();
  const host = reqHeaders.get("x-forwarded-host") ?? reqHeaders.get("host");
  const proto =
    reqHeaders.get("x-forwarded-proto") ??
    (host?.startsWith("localhost") || host?.startsWith("127.0.0.1")
      ? "http"
      : "https");
  const siteUrl = host ? `${proto}://${host}` : "";

  return (
    <SetupGuide
      status={status}
      migrationCount={BUNDLED_MIGRATIONS.length}
      defaults={{
        encryptionKey: randomHex(32),
        cronSecret: randomHex(32),
        siteUrl,
      }}
    />
  );
}

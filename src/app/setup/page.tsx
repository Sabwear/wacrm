import { connection } from "next/server";
import { redirect } from "next/navigation";
import { SetupGuide, type SetupStatus } from "@/components/setup/setup-guide";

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
  };

  if (status.supabaseUrl && status.supabaseAnonKey) {
    redirect("/login");
  }

  return <SetupGuide status={status} />;
}

import { connection, NextResponse } from "next/server";
import { readSetupEnv } from "@/lib/setup/guard";

export async function GET() {
  await connection();

  const payload = {
    url:
      process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() ||
      readSetupEnv("NEXT_PUBLIC_SUPABASE_URL"),
    anonKey:
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim() ||
      readSetupEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY"),
  };

  return new NextResponse(`window.__WACRM_ENV__=${JSON.stringify(payload)};`, {
    status: 200,
    headers: {
      "Content-Type": "application/javascript; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

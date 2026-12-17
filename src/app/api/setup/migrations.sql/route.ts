import { connection, NextResponse } from "next/server";
import { isMigrationSetupAllowed } from "@/lib/setup/guard";
import { BUNDLED_MIGRATIONS } from "@/lib/setup/migrations.generated";

export async function GET() {
  await connection();

  if (!(await isMigrationSetupAllowed())) {
    return NextResponse.json(
      { error: "Setup is already completed." },
      { status: 403 },
    );
  }

  const header = [
    "-- wacrm combined Supabase migrations",
    `-- Total files: ${BUNDLED_MIGRATIONS.length}`,
    "",
    "CREATE SCHEMA IF NOT EXISTS supabase_migrations;",
    "CREATE TABLE IF NOT EXISTS supabase_migrations.schema_migrations (",
    "  version text NOT NULL PRIMARY KEY,",
    "  statements text[],",
    "  name text",
    ");",
    "",
  ].join("\n");

  const body = BUNDLED_MIGRATIONS.map((m) => {
    const safeVersion = m.version.replace(/'/g, "''");
    const safeName = m.name.replace(/'/g, "''");
    return [
      `-- ============================================================`,
      `-- Migration: ${m.filename}`,
      `-- ============================================================`,
      m.sql.trim(),
      `INSERT INTO supabase_migrations.schema_migrations (version, name) VALUES ('${safeVersion}', '${safeName}') ON CONFLICT (version) DO NOTHING;`,
      "",
    ].join("\n");
  }).join("\n");

  return new NextResponse(`${header}\n${body}`, {
    status: 200,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Content-Disposition": 'attachment; filename="wacrm-migrations.sql"',
      "Cache-Control": "no-store",
    },
  });
}

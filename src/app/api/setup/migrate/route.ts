import { connection, NextResponse } from "next/server";
import { extractSupabaseProjectRef } from "@/lib/setup/env-bundle";
import { isSetupCompleted } from "@/lib/setup/guard";
import { BUNDLED_MIGRATIONS } from "@/lib/setup/migrations.generated";

interface MigrateRequestBody {
  supabaseUrl?: unknown;
  accessToken?: unknown;
  action?: unknown;
  batchSize?: unknown;
}

class SupabaseApiError extends Error {
  status: number;

  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

async function runSupabaseQuery(
  projectRef: string,
  accessToken: string,
  query: string,
): Promise<unknown> {
  const res = await fetch(
    `https://api.supabase.com/v1/projects/${encodeURIComponent(projectRef)}/database/query`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ query }),
    },
  );

  const rawText = await res.text();
  let parsed: unknown = null;
  try {
    parsed = rawText ? JSON.parse(rawText) : null;
  } catch {
    parsed = null;
  }

  if (!res.ok) {
    if (res.status === 401 || res.status === 403) {
      throw new SupabaseApiError(
        "Invalid or unauthorized Supabase Access Token. Create a Personal Access Token at supabase.com/dashboard/account/tokens.",
        res.status,
      );
    }
    if (res.status === 404) {
      throw new SupabaseApiError(
        `Supabase project "${projectRef}" was not found for this access token.`,
        404,
      );
    }
    const obj =
      parsed && typeof parsed === "object"
        ? (parsed as Record<string, unknown>)
        : null;
    const msg =
      (typeof obj?.message === "string" && obj.message) ||
      (typeof obj?.error === "string" && obj.error) ||
      rawText ||
      `Supabase API error (${res.status})`;
    throw new SupabaseApiError(msg, res.status >= 400 ? res.status : 500);
  }

  return parsed;
}

function escapeSqlLiteral(val: string): string {
  return val.replace(/'/g, "''");
}

async function ensureAndListAppliedVersions(
  projectRef: string,
  accessToken: string,
): Promise<Set<string>> {
  await runSupabaseQuery(
    projectRef,
    accessToken,
    `CREATE SCHEMA IF NOT EXISTS supabase_migrations;
CREATE TABLE IF NOT EXISTS supabase_migrations.schema_migrations (
  version text NOT NULL PRIMARY KEY,
  statements text[],
  name text
);`,
  );

  const rows = await runSupabaseQuery(
    projectRef,
    accessToken,
    "SELECT version FROM supabase_migrations.schema_migrations ORDER BY version;",
  );

  const applied = new Set<string>();
  if (Array.isArray(rows)) {
    for (const row of rows) {
      if (
        row &&
        typeof row === "object" &&
        "version" in row &&
        typeof (row as { version?: unknown }).version === "string"
      ) {
        applied.add((row as { version: string }).version);
      }
    }
  }
  return applied;
}

export async function POST(req: Request) {
  await connection();

  if (isSetupCompleted()) {
    return NextResponse.json(
      { error: "Setup is already completed." },
      { status: 403 },
    );
  }

  let body: MigrateRequestBody;
  try {
    body = (await req.json()) as MigrateRequestBody;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const supabaseUrl =
    typeof body.supabaseUrl === "string" ? body.supabaseUrl.trim() : "";
  const accessToken =
    typeof body.accessToken === "string" ? body.accessToken.trim() : "";
  const action = body.action === "apply-next" ? "apply-next" : "status";
  const rawBatch =
    typeof body.batchSize === "number" && Number.isFinite(body.batchSize)
      ? Math.trunc(body.batchSize)
      : 5;
  const batchSize = Math.min(Math.max(rawBatch, 1), 10);

  const projectRef = extractSupabaseProjectRef(supabaseUrl);
  if (!projectRef || !/^[a-z0-9-]+$/i.test(projectRef)) {
    return NextResponse.json(
      {
        error:
          "Enter a valid Supabase Project URL (for example https://your-project.supabase.co).",
      },
      { status: 400 },
    );
  }

  if (!accessToken) {
    return NextResponse.json(
      {
        error:
          "Supabase Access Token is required to run migrations automatically.",
      },
      { status: 400 },
    );
  }

  try {
    const appliedSet = await ensureAndListAppliedVersions(
      projectRef,
      accessToken,
    );
    const total = BUNDLED_MIGRATIONS.length;

    if (action === "status") {
      const pending = BUNDLED_MIGRATIONS.filter(
        (m) => !appliedSet.has(m.version),
      );
      const appliedCount = total - pending.length;
      return NextResponse.json({
        ok: true,
        projectRef,
        total,
        appliedCount,
        remainingCount: pending.length,
        done: pending.length === 0,
        nextFilename: pending[0]?.filename ?? null,
      });
    }

    const pending = BUNDLED_MIGRATIONS.filter(
      (m) => !appliedSet.has(m.version),
    );
    const batch = pending.slice(0, batchSize);
    const appliedNow: string[] = [];

    for (const migration of batch) {
      const wrappedSql = `BEGIN;
${migration.sql}
INSERT INTO supabase_migrations.schema_migrations (version, name)
VALUES ('${escapeSqlLiteral(migration.version)}', '${escapeSqlLiteral(migration.name)}')
ON CONFLICT (version) DO NOTHING;
COMMIT;`;

      try {
        await runSupabaseQuery(projectRef, accessToken, wrappedSql);
        appliedSet.add(migration.version);
        appliedNow.push(migration.filename);
      } catch (err) {
        const message =
          err instanceof Error ? err.message : "Migration execution failed.";
        const appliedCount = BUNDLED_MIGRATIONS.filter((m) =>
          appliedSet.has(m.version),
        ).length;
        return NextResponse.json(
          {
            ok: false,
            error: `Failed on ${migration.filename}: ${message}`,
            failedFilename: migration.filename,
            appliedNow,
            total,
            appliedCount,
            remainingCount: total - appliedCount,
          },
          { status: err instanceof SupabaseApiError ? err.status : 422 },
        );
      }
    }

    const remaining = BUNDLED_MIGRATIONS.filter(
      (m) => !appliedSet.has(m.version),
    );
    const appliedCount = total - remaining.length;

    return NextResponse.json({
      ok: true,
      projectRef,
      appliedNow,
      total,
      appliedCount,
      remainingCount: remaining.length,
      done: remaining.length === 0,
      nextFilename: remaining[0]?.filename ?? null,
    });
  } catch (err) {
    const status = err instanceof SupabaseApiError ? err.status : 500;
    const message =
      err instanceof Error
        ? err.message
        : "Could not communicate with Supabase Management API.";
    return NextResponse.json({ error: message }, { status });
  }
}

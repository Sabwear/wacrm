import { connection, NextResponse } from "next/server";
import { extractSupabaseProjectRef } from "@/lib/setup/env-bundle";
import { isMigrationSetupAllowed } from "@/lib/setup/guard";
import { BUNDLED_MIGRATIONS } from "@/lib/setup/migrations.generated";

interface MigrateRequestBody {
  supabaseUrl?: unknown;
  projectRef?: unknown;
  accessToken?: unknown;
  siteUrl?: unknown;
  action?: unknown;
  batchSize?: unknown;
}

interface SupabaseProjectItem {
  id?: string;
  name?: string;
  region?: string;
  status?: string;
}

interface SupabaseApiKeyItem {
  name?: string;
  api_key?: string;
  type?: string;
}

class SupabaseApiError extends Error {
  status: number;

  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

async function supabaseManagementFetch<T>(
  path: string,
  accessToken: string,
  init?: RequestInit,
): Promise<T> {
  const res = await fetch(`https://api.supabase.com/v1${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      ...(init?.headers ?? {}),
    },
  });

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
        "Invalid or unauthorized Supabase Personal Access Token. Create one at supabase.com/dashboard/account/tokens.",
        res.status,
      );
    }
    if (res.status === 404) {
      throw new SupabaseApiError(
        "Supabase project was not found for this access token.",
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

  return parsed as T;
}

async function runSupabaseQuery(
  projectRef: string,
  accessToken: string,
  query: string,
): Promise<unknown> {
  return supabaseManagementFetch(
    `/projects/${encodeURIComponent(projectRef)}/database/query`,
    accessToken,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ query }),
    },
  );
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

function buildStatusSummary(appliedSet: Set<string>) {
  const total = BUNDLED_MIGRATIONS.length;
  const pending = BUNDLED_MIGRATIONS.filter((m) => !appliedSet.has(m.version));
  const appliedCount = total - pending.length;
  return {
    total,
    appliedCount,
    remainingCount: pending.length,
    done: pending.length === 0,
    nextFilename: pending[0]?.filename ?? null,
    pending,
  };
}

async function fetchProjectApiKeys(projectRef: string, accessToken: string) {
  try {
    const keys = await supabaseManagementFetch<SupabaseApiKeyItem[]>(
      `/projects/${encodeURIComponent(projectRef)}/api-keys?reveal=true`,
      accessToken,
    );
    if (!Array.isArray(keys)) return { anonKey: "", serviceRoleKey: "" };
    let anonKey = "";
    let serviceRoleKey = "";
    for (const item of keys) {
      if (typeof item?.api_key !== "string" || !item.api_key.trim()) continue;
      const name = (item.name ?? "").toLowerCase();
      if (!anonKey && (name === "anon" || name === "publishable")) {
        anonKey = item.api_key.trim();
      }
      if (!serviceRoleKey && (name === "service_role" || name === "secret")) {
        serviceRoleKey = item.api_key.trim();
      }
    }
    return { anonKey, serviceRoleKey };
  } catch {
    return { anonKey: "", serviceRoleKey: "" };
  }
}

async function syncSupabaseAuthUrls(
  projectRef: string,
  accessToken: string,
  siteUrl: string,
): Promise<boolean> {
  const cleanOrigin = siteUrl.trim().replace(/\/+$/, "");
  if (!/^https?:\/\/[^/\s]+$/i.test(cleanOrigin)) return false;

  try {
    const current = await supabaseManagementFetch<{
      site_url?: string;
      uri_allow_list?: string;
    }>(`/projects/${encodeURIComponent(projectRef)}/config/auth`, accessToken);

    const existingList = (current?.uri_allow_list ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const wildcard = `${cleanOrigin}/**`;
    const mergedList = existingList.includes(wildcard)
      ? existingList
      : [...existingList, wildcard];

    const currentSite = (current?.site_url ?? "").trim();
    const shouldReplaceSite =
      !currentSite || currentSite.startsWith("http://localhost");

    await supabaseManagementFetch(
      `/projects/${encodeURIComponent(projectRef)}/config/auth`,
      accessToken,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(shouldReplaceSite ? { site_url: cleanOrigin } : {}),
          uri_allow_list: mergedList.join(","),
        }),
      },
    );
    return true;
  } catch {
    return false;
  }
}

export async function POST(req: Request) {
  await connection();

  if (!(await isMigrationSetupAllowed())) {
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
  const explicitRef =
    typeof body.projectRef === "string" ? body.projectRef.trim() : "";
  const accessToken =
    typeof body.accessToken === "string" ? body.accessToken.trim() : "";
  const siteUrl =
    typeof body.siteUrl === "string" ? body.siteUrl.trim() : "";
  const action =
    body.action === "apply-next"
      ? "apply-next"
      : body.action === "discover"
        ? "discover"
        : "status";
  const rawBatch =
    typeof body.batchSize === "number" && Number.isFinite(body.batchSize)
      ? Math.trunc(body.batchSize)
      : 5;
  const batchSize = Math.min(Math.max(rawBatch, 1), 10);

  if (!accessToken) {
    return NextResponse.json(
      {
        error: "Paste your Supabase Personal Access Token (sbp_...) first.",
      },
      { status: 400 },
    );
  }

  const parsedRef =
    (explicitRef && /^[a-z0-9-]+$/i.test(explicitRef) ? explicitRef : null) ||
    extractSupabaseProjectRef(supabaseUrl);

  try {
    if (action === "discover") {
      const rawProjects = await supabaseManagementFetch<SupabaseProjectItem[]>(
        "/projects",
        accessToken,
      );
      const projects = Array.isArray(rawProjects)
        ? rawProjects
            .filter((p) => typeof p?.id === "string" && typeof p?.name === "string")
            .map((p) => ({
              id: p.id as string,
              name: p.name as string,
              region: typeof p.region === "string" ? p.region : "",
              status: typeof p.status === "string" ? p.status : "",
            }))
        : [];

      const targetRef =
        (parsedRef && projects.some((p) => p.id === parsedRef)
          ? parsedRef
          : null) || (projects.length === 1 ? projects[0].id : null);

      if (!targetRef) {
        return NextResponse.json({
          ok: true,
          projects,
          selectedProject: null,
          migrationStatus: null,
        });
      }

      const [keys, appliedSet, authConfigured] = await Promise.all([
        fetchProjectApiKeys(targetRef, accessToken),
        ensureAndListAppliedVersions(targetRef, accessToken),
        siteUrl
          ? syncSupabaseAuthUrls(targetRef, accessToken, siteUrl)
          : Promise.resolve(false),
      ]);
      const summary = buildStatusSummary(appliedSet);

      return NextResponse.json({
        ok: true,
        projects,
        authConfigured,
        selectedProject: {
          ref: targetRef,
          supabaseUrl: `https://${targetRef}.supabase.co`,
          anonKey: keys.anonKey,
          serviceRoleKey: keys.serviceRoleKey,
        },
        migrationStatus: {
          total: summary.total,
          appliedCount: summary.appliedCount,
          remainingCount: summary.remainingCount,
          done: summary.done,
          nextFilename: summary.nextFilename,
        },
      });
    }

    if (!parsedRef || !/^[a-z0-9-]+$/i.test(parsedRef)) {
      return NextResponse.json(
        {
          error:
            "Select a Supabase project or enter a valid Project URL (https://<ref>.supabase.co).",
        },
        { status: 400 },
      );
    }

    const appliedSet = await ensureAndListAppliedVersions(
      parsedRef,
      accessToken,
    );

    if (action === "status") {
      const summary = buildStatusSummary(appliedSet);
      return NextResponse.json({
        ok: true,
        projectRef: parsedRef,
        total: summary.total,
        appliedCount: summary.appliedCount,
        remainingCount: summary.remainingCount,
        done: summary.done,
        nextFilename: summary.nextFilename,
      });
    }

    const initialSummary = buildStatusSummary(appliedSet);
    const batch = initialSummary.pending.slice(0, batchSize);
    const appliedNow: string[] = [];

    for (const migration of batch) {
      const wrappedSql = `BEGIN;
${migration.sql}
INSERT INTO supabase_migrations.schema_migrations (version, name)
VALUES ('${escapeSqlLiteral(migration.version)}', '${escapeSqlLiteral(migration.name)}')
ON CONFLICT (version) DO NOTHING;
COMMIT;`;

      try {
        await runSupabaseQuery(parsedRef, accessToken, wrappedSql);
        appliedSet.add(migration.version);
        appliedNow.push(migration.filename);
      } catch (err) {
        const message =
          err instanceof Error ? err.message : "Migration execution failed.";
        const afterErr = buildStatusSummary(appliedSet);
        return NextResponse.json(
          {
            ok: false,
            error: `Failed on ${migration.filename}: ${message}`,
            failedFilename: migration.filename,
            appliedNow,
            total: afterErr.total,
            appliedCount: afterErr.appliedCount,
            remainingCount: afterErr.remainingCount,
          },
          { status: err instanceof SupabaseApiError ? err.status : 422 },
        );
      }
    }

    const finalSummary = buildStatusSummary(appliedSet);
    if (finalSummary.done) {
      await runSupabaseQuery(
        parsedRef,
        accessToken,
        "NOTIFY pgrst, 'reload schema';",
      ).catch(() => {});
    }
    const authConfigured =
      finalSummary.done && siteUrl
        ? await syncSupabaseAuthUrls(parsedRef, accessToken, siteUrl)
        : false;
    return NextResponse.json({
      ok: true,
      projectRef: parsedRef,
      appliedNow,
      authConfigured,
      total: finalSummary.total,
      appliedCount: finalSummary.appliedCount,
      remainingCount: finalSummary.remainingCount,
      done: finalSummary.done,
      nextFilename: finalSummary.nextFilename,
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

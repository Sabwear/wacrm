"use client";

import { useMemo, useState } from "react";
import {
  AlertCircle,
  Check,
  CheckCircle2,
  ChevronDown,
  CloudUpload,
  Copy,
  Database,
  Download,
  ExternalLink,
  Loader2,
  Play,
  RefreshCw,
} from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { WhatsAppLogoMark } from "@/components/icons/whatsapp-icon";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  buildEnvEntries,
  extractSupabaseProjectRef,
  formatDotEnv,
  parseSupabaseEnvInput,
  type SetupEnvValues,
  type SetupStatus,
} from "@/lib/setup/env-bundle";

export type { SetupStatus };

export interface SetupGuideDefaults {
  supabaseUrl: string;
  supabaseAnonKey: string;
  encryptionKey: string;
  cronSecret: string;
  siteUrl: string;
}

interface SupabaseProjectOption {
  id: string;
  name: string;
  region: string;
}

interface MigrationProgressState {
  total: number;
  appliedCount: number;
  remainingCount: number;
  done: boolean;
  nextFilename: string | null;
}

interface CfAccountOption {
  id: string;
  name: string;
}

function downloadTextFile(filename: string, content: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

export function SetupGuide({
  status,
  dbMissing = true,
  migrationCount,
  defaults,
}: {
  status: SetupStatus;
  dbMissing?: boolean;
  migrationCount: number;
  defaults: SetupGuideDefaults;
}) {
  const [values, setValues] = useState<SetupEnvValues>({
    supabaseUrl: defaults.supabaseUrl,
    supabaseAnonKey: defaults.supabaseAnonKey,
    supabaseServiceRoleKey: "",
    encryptionKey: defaults.encryptionKey,
    cronSecret: defaults.cronSecret,
    metaAppSecret: "",
    siteUrl: defaults.siteUrl,
  });

  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Supabase token + discovery + migrations
  const [supabaseAccessToken, setSupabaseAccessToken] = useState("");
  const [projects, setProjects] = useState<SupabaseProjectOption[]>([]);
  const [selectedRef, setSelectedRef] = useState(() =>
    extractSupabaseProjectRef(defaults.supabaseUrl) ?? "",
  );
  const [migrationChecking, setMigrationChecking] = useState(false);
  const [migrationRunning, setMigrationRunning] = useState(false);
  const [migrationState, setMigrationState] =
    useState<MigrationProgressState | null>(null);
  const [supabaseError, setSupabaseError] = useState<string | null>(null);
  const [copyingAllSql, setCopyingAllSql] = useState(false);

  // Cloudflare direct upload
  const [cfApiToken, setCfApiToken] = useState("");
  const [cfAccountId, setCfAccountId] = useState("");
  const [cfWorkerName, setCfWorkerName] = useState("watsapp");
  const [cfAccounts, setCfAccounts] = useState<CfAccountOption[]>([]);
  const [cfSaving, setCfSaving] = useState(false);
  const [cfError, setCfError] = useState<string | null>(null);
  const [cfSavedKeys, setCfSavedKeys] = useState<string[] | null>(null);

  const copyText = async (id: string, text: string) => {
    if (!text) return;
    await navigator.clipboard.writeText(text);
    setCopiedId(id);
    setTimeout(() => {
      setCopiedId((current) => (current === id ? null : current));
    }, 2000);
  };

  const entries = useMemo(() => buildEnvEntries(values, status), [values, status]);
  const dotEnvContent = useMemo(
    () => formatDotEnv(entries, { onlyMissing: false }),
    [entries],
  );
  const projectRef = useMemo(
    () => selectedRef || extractSupabaseProjectRef(values.supabaseUrl) || "",
    [selectedRef, values.supabaseUrl],
  );

  const readySecretsMap = useMemo(() => {
    const out: Record<string, string> = {};
    for (const entry of entries) {
      if (entry.value) {
        out[entry.key] = entry.value;
      }
    }
    return out;
  }, [entries]);

  const discoverAndCheckSupabase = async (overrideRef?: string) => {
    setSupabaseError(null);
    const token = supabaseAccessToken.trim();
    if (!token) {
      setSupabaseError("Paste your Supabase Personal Access Token (sbp_...) first.");
      return;
    }

    setMigrationChecking(true);
    try {
      const res = await fetch("/api/setup/migrate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          accessToken: token,
          supabaseUrl: values.supabaseUrl,
          projectRef: overrideRef ?? (selectedRef || undefined),
          siteUrl: values.siteUrl,
          action: "discover",
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setSupabaseError(json.error ?? "Failed to connect to Supabase.");
        return;
      }

      const foundProjects = Array.isArray(json.projects)
        ? (json.projects as SupabaseProjectOption[])
        : [];
      setProjects(foundProjects);

      if (foundProjects.length === 0) {
        setSupabaseError(
          "No Supabase projects found under this account. Create a free project on supabase.com first.",
        );
        return;
      }

      if (json.selectedProject) {
        const sp = json.selectedProject as {
          ref: string;
          supabaseUrl: string;
          anonKey?: string;
          serviceRoleKey?: string;
        };
        setSelectedRef(sp.ref);
        setValues((prev) => ({
          ...prev,
          supabaseUrl: sp.supabaseUrl || prev.supabaseUrl,
          supabaseAnonKey: sp.anonKey || prev.supabaseAnonKey,
          supabaseServiceRoleKey:
            sp.serviceRoleKey || prev.supabaseServiceRoleKey,
        }));
      }

      if (json.migrationStatus) {
        setMigrationState(json.migrationStatus as MigrationProgressState);
      }
    } catch {
      setSupabaseError("Network error while connecting to Supabase.");
    } finally {
      setMigrationChecking(false);
    }
  };

  const runAllMigrations = async () => {
    setSupabaseError(null);
    const token = supabaseAccessToken.trim();
    if (!token) {
      setSupabaseError("Paste your Supabase Personal Access Token (sbp_...) first.");
      return;
    }
    if (!projectRef) {
      await discoverAndCheckSupabase();
      return;
    }

    setMigrationRunning(true);
    try {
      let done = false;
      while (!done) {
        const res = await fetch("/api/setup/migrate", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            accessToken: token,
            projectRef,
            supabaseUrl: values.supabaseUrl,
            siteUrl: values.siteUrl,
            action: "apply-next",
            batchSize: 5,
          }),
        });
        const json = await res.json();
        if (!res.ok) {
          if (typeof json.total === "number") {
            setMigrationState({
              total: json.total,
              appliedCount: json.appliedCount ?? 0,
              remainingCount: json.remainingCount ?? json.total,
              done: false,
              nextFilename: json.failedFilename ?? null,
            });
          }
          setSupabaseError(json.error ?? "Failed to apply migrations.");
          break;
        }
        done = Boolean(json.done);
        setMigrationState({
          total: json.total,
          appliedCount: json.appliedCount,
          remainingCount: json.remainingCount,
          done,
          nextFilename: json.nextFilename ?? null,
        });
      }
    } catch {
      setSupabaseError("Network error while applying migrations.");
    } finally {
      setMigrationRunning(false);
    }
  };

  const copyAllSql = async () => {
    setCopyingAllSql(true);
    setSupabaseError(null);
    try {
      const res = await fetch("/api/setup/migrations.sql");
      if (!res.ok) {
        setSupabaseError("Could not load SQL script.");
        return;
      }
      const sql = await res.text();
      await navigator.clipboard.writeText(sql);
      setCopiedId("all-sql");
      setTimeout(() => {
        setCopiedId((current) => (current === "all-sql" ? null : current));
      }, 2000);
    } catch {
      setSupabaseError("Failed to copy SQL script.");
    } finally {
      setCopyingAllSql(false);
    }
  };

  const saveToCloudflare = async () => {
    setCfError(null);
    setCfSavedKeys(null);

    if (!cfApiToken.trim()) {
      setCfError("Paste your Cloudflare API Token first.");
      return;
    }
    if (!values.supabaseUrl.trim() || !values.supabaseAnonKey.trim()) {
      setCfError(
        "Connect Supabase in Step 1 first (or enter your Supabase URL & Anon Key manually).",
      );
      return;
    }

    setCfSaving(true);
    try {
      const res = await fetch("/api/setup/cloudflare", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          apiToken: cfApiToken,
          accountId: cfAccountId,
          workerName: cfWorkerName,
          action: "save-secrets",
          secrets: readySecretsMap,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        if (Array.isArray(json.accounts)) {
          setCfAccounts(json.accounts);
        }
        setCfError(json.error ?? "Failed to save variables to Cloudflare.");
        return;
      }
      if (typeof json.accountId === "string" && !cfAccountId) {
        setCfAccountId(json.accountId);
      }
      setCfSavedKeys(Array.isArray(json.savedKeys) ? json.savedKeys : []);
    } catch {
      setCfError("Network error while saving variables to Cloudflare.");
    } finally {
      setCfSaving(false);
    }
  };

  const progressPct = migrationState
    ? Math.round(
        (migrationState.appliedCount / Math.max(migrationState.total, 1)) * 100,
      )
    : 0;

  const supabaseProjectBase = projectRef
    ? `https://supabase.com/dashboard/project/${projectRef}`
    : "https://supabase.com/dashboard/project/_";

  const statusChips = [
    { label: "Supabase URL", ok: status.supabaseUrl },
    { label: "Anon Key", ok: status.supabaseAnonKey },
    { label: "Service Role", ok: status.supabaseServiceRoleKey },
    { label: "Encryption Key", ok: status.encryptionKey },
    { label: "Cron Secret", ok: status.cronSecret },
    { label: "Meta Secret", ok: status.metaAppSecret },
  ];

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4 py-10">
      <div className="w-full max-w-2xl space-y-5">
        <Card className="border-border bg-card">
          <CardHeader className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-3">
                <WhatsAppLogoMark size="md" />
                <CardTitle className="font-heading text-2xl text-foreground">
                  wacrm Quick Setup
                </CardTitle>
              </div>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => window.location.reload()}
              >
                <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
                Refresh Status
              </Button>
            </div>
            <CardDescription className="text-muted-foreground">
              {status.supabaseUrl && status.supabaseAnonKey && dbMissing
                ? `Your Cloudflare environment is connected, but the Supabase database tables (${migrationCount} migrations) have not been created yet.`
                : `Two quick steps to connect Supabase, create your database tables (${migrationCount} migrations), and push your config to Cloudflare.`}
            </CardDescription>

            {/* Live Worker Env Status Chips */}
            <div className="flex flex-wrap gap-1.5 pt-1">
              {statusChips.map((chip) => (
                <span
                  key={chip.label}
                  className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${
                    chip.ok
                      ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-500"
                      : "border-amber-500/30 bg-amber-500/10 text-amber-500"
                  }`}
                >
                  {chip.ok ? (
                    <CheckCircle2 className="h-3 w-3" />
                  ) : (
                    <AlertCircle className="h-3 w-3" />
                  )}
                  {chip.label}
                </span>
              ))}
              <span
                className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${
                  !dbMissing || migrationState?.done
                    ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-500"
                    : "border-amber-500/30 bg-amber-500/10 text-amber-500"
                }`}
              >
                {!dbMissing || migrationState?.done ? (
                  <CheckCircle2 className="h-3 w-3" />
                ) : (
                  <AlertCircle className="h-3 w-3" />
                )}
                Database Tables
              </span>
            </div>
          </CardHeader>

          <CardContent className="space-y-6">
            {/* STEP 1: SUPABASE & DATABASE */}
            <div className="space-y-4 rounded-lg border border-border bg-muted/20 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="inline-flex items-center gap-2 text-sm font-semibold text-foreground">
                  <Database className="h-4 w-4 text-primary" />
                  1. Connect Supabase &amp; Setup Database
                </h2>
                <a
                  href="https://supabase.com/dashboard/account/tokens"
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-xs font-medium text-primary underline"
                >
                  Get Supabase Token
                  <ExternalLink className="h-3 w-3" />
                </a>
              </div>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void discoverAndCheckSupabase();
                }}
                className="flex flex-col gap-2 sm:flex-row sm:items-end"
              >
                <div className="min-w-0 flex-1 space-y-1.5">
                  <Label htmlFor="supabase-pat" className="text-xs">
                    Supabase Personal Access Token (auto-fills keys &amp; runs SQL)
                  </Label>
                  <Input
                    id="supabase-pat"
                    type="password"
                    value={supabaseAccessToken}
                    onChange={(e) => setSupabaseAccessToken(e.target.value)}
                    placeholder="sbp_xxxxxxxxxxxxxxxxxxxxxxxx"
                    className="font-mono text-xs"
                  />
                </div>
                <Button
                  type="submit"
                  size="sm"
                  disabled={migrationChecking || migrationRunning}
                >
                  {migrationChecking ? (
                    <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
                  )}
                  Connect &amp; Check
                </Button>
              </form>

              {/* Multi-project selector if user has more than 1 Supabase project */}
              {projects.length > 1 && (
                <div className="space-y-1.5">
                  <Label htmlFor="sb-project-select" className="text-xs">
                    Select Supabase Project
                  </Label>
                  <select
                    id="sb-project-select"
                    value={projectRef}
                    onChange={(e) => {
                      const nextRef = e.target.value;
                      setSelectedRef(nextRef);
                      if (nextRef) void discoverAndCheckSupabase(nextRef);
                    }}
                    className="flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-xs"
                  >
                    <option value="">Choose a project...</option>
                    {projects.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} ({p.id}
                        {p.region ? ` · ${p.region}` : ""})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {/* Connected summary + Run Migrations CTA */}
              {values.supabaseUrl && (
                <div className="space-y-3 rounded-md border border-border bg-background p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="min-w-0">
                      <div className="font-medium text-foreground truncate">
                        {values.supabaseUrl}
                      </div>
                      <div className="text-[11px] text-muted-foreground">
                        {values.supabaseAnonKey ? "Anon Key ready ✓" : "Anon Key missing"}{" "}
                        ·{" "}
                        {values.supabaseServiceRoleKey || status.supabaseServiceRoleKey
                          ? "Service Role ready ✓"
                          : "Service Role missing"}
                      </div>
                    </div>

                    {migrationState?.done ? (
                      <a href="/dashboard" className={buttonVariants({ size: "sm" })}>
                        Open Dashboard
                      </a>
                    ) : (
                      <Button
                        type="button"
                        size="sm"
                        disabled={migrationRunning || migrationChecking}
                        onClick={runAllMigrations}
                      >
                        {migrationRunning ? (
                          <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Play className="mr-1.5 h-3.5 w-3.5" />
                        )}
                        Run {migrationState?.remainingCount ?? migrationCount} Migrations
                      </Button>
                    )}
                  </div>

                  {migrationState && (
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between text-xs">
                        <span
                          className={
                            migrationState.done
                              ? "inline-flex items-center gap-1 font-medium text-emerald-500"
                              : "text-foreground"
                          }
                        >
                          {migrationState.done ? (
                            <>
                              <CheckCircle2 className="h-3.5 w-3.5" />
                              All {migrationState.total} migrations applied!
                            </>
                          ) : (
                            `Applied ${migrationState.appliedCount} / ${migrationState.total}`
                          )}
                        </span>
                        <span className="text-muted-foreground">{progressPct}%</span>
                      </div>
                      <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
                        <div
                          className="h-full bg-primary transition-all duration-300"
                          style={{ width: `${progressPct}%` }}
                        />
                      </div>
                      {migrationState.nextFilename && !migrationState.done && (
                        <p className="truncate font-mono text-[11px] text-muted-foreground">
                          Next: {migrationState.nextFilename}
                        </p>
                      )}
                    </div>
                  )}
                </div>
              )}

              {supabaseError && (
                <div className="flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive/10 p-2.5 text-xs text-destructive">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{supabaseError}</span>
                </div>
              )}

              {/* Clean collapsible manual fallback */}
              <details className="group rounded-md border border-border/70 bg-background/50 px-3 py-2 text-xs">
                <summary className="flex cursor-pointer list-none items-center justify-between font-medium text-muted-foreground hover:text-foreground">
                  <span>Or enter Supabase keys / download SQL manually</span>
                  <ChevronDown className="h-4 w-4 transition-transform group-open:rotate-180" />
                </summary>
                <div className="mt-3 space-y-3 border-t border-border pt-3">
                  <Textarea
                    rows={2}
                    placeholder="Optional: paste a Supabase .env snippet here to fill fields below..."
                    className="font-mono text-xs"
                    onChange={(e) => {
                      const parsed = parseSupabaseEnvInput(e.target.value);
                      if (Object.keys(parsed).length > 0) {
                        setValues((prev) => ({ ...prev, ...parsed }));
                      }
                    }}
                  />
                  <div className="grid gap-2.5 sm:grid-cols-2">
                    <Input
                      value={values.supabaseUrl}
                      onChange={(e) =>
                        setValues((v) => ({ ...v, supabaseUrl: e.target.value }))
                      }
                      placeholder="NEXT_PUBLIC_SUPABASE_URL"
                      className="font-mono text-xs sm:col-span-2"
                    />
                    <Input
                      type="password"
                      value={values.supabaseAnonKey}
                      onChange={(e) =>
                        setValues((v) => ({
                          ...v,
                          supabaseAnonKey: e.target.value,
                        }))
                      }
                      placeholder="NEXT_PUBLIC_SUPABASE_ANON_KEY"
                      className="font-mono text-xs"
                    />
                    <Input
                      type="password"
                      value={values.supabaseServiceRoleKey}
                      onChange={(e) =>
                        setValues((v) => ({
                          ...v,
                          supabaseServiceRoleKey: e.target.value,
                        }))
                      }
                      placeholder="SUPABASE_SERVICE_ROLE_KEY"
                      className="font-mono text-xs"
                    />
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      onClick={copyAllSql}
                      disabled={copyingAllSql}
                    >
                      {copyingAllSql ? (
                        <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                      ) : copiedId === "all-sql" ? (
                        <Check className="mr-1.5 h-3.5 w-3.5 text-emerald-500" />
                      ) : (
                        <Copy className="mr-1.5 h-3.5 w-3.5" />
                      )}
                      {copiedId === "all-sql" ? "Copied SQL!" : "Copy All SQL"}
                    </Button>
                    <a
                      href="/api/setup/migrations.sql"
                      download="wacrm-migrations.sql"
                      className={buttonVariants({ variant: "outline", size: "sm" })}
                    >
                      <Download className="mr-1.5 h-3.5 w-3.5" />
                      Download .sql
                    </a>
                    <a
                      href={`${supabaseProjectBase}/sql/new`}
                      target="_blank"
                      rel="noreferrer"
                      className={buttonVariants({ variant: "outline", size: "sm" })}
                    >
                      Open SQL Editor
                      <ExternalLink className="ml-1.5 h-3.5 w-3.5" />
                    </a>
                  </div>
                </div>
              </details>
            </div>

            {/* STEP 2: SAVE TO CLOUDFLARE */}
            <div className="space-y-4 rounded-lg border border-primary/30 bg-primary/5 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="inline-flex items-center gap-2 text-sm font-semibold text-foreground">
                  <CloudUpload className="h-4 w-4 text-primary" />
                  2. Save Variables to Cloudflare Worker
                </h2>
                <a
                  href="https://dash.cloudflare.com/profile/api-tokens"
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-xs font-medium text-primary underline"
                >
                  Create Workers Token
                  <ExternalLink className="h-3 w-3" />
                </a>
              </div>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void saveToCloudflare();
                }}
                className="space-y-3"
              >
                <div className="grid gap-2.5 sm:grid-cols-2">
                  <div className="space-y-1 sm:col-span-2">
                    <Label htmlFor="cf-token" className="text-xs">
                      Cloudflare API Token (use{" "}
                      <strong>Edit Cloudflare Workers</strong> template)
                    </Label>
                    <Input
                      id="cf-token"
                      type="password"
                      value={cfApiToken}
                      onChange={(e) => setCfApiToken(e.target.value)}
                      placeholder="Paste Cloudflare API Token"
                      className="font-mono text-xs"
                    />
                  </div>

                  <div className="space-y-1">
                    <Label htmlFor="cf-worker" className="text-xs">
                      Worker Name
                    </Label>
                    <Input
                      id="cf-worker"
                      value={cfWorkerName}
                      onChange={(e) => setCfWorkerName(e.target.value)}
                      placeholder="watsapp"
                      className="font-mono text-xs"
                    />
                  </div>

                  <div className="space-y-1">
                    <Label htmlFor="cf-account" className="text-xs">
                      Account ID (auto-detected)
                    </Label>
                    {cfAccounts.length > 1 ? (
                      <select
                        id="cf-account"
                        value={cfAccountId}
                        onChange={(e) => setCfAccountId(e.target.value)}
                        className="flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 font-mono text-xs"
                      >
                        <option value="">Select account...</option>
                        {cfAccounts.map((acc) => (
                          <option key={acc.id} value={acc.id}>
                            {acc.name} ({acc.id.slice(0, 8)}…)
                          </option>
                        ))}
                      </select>
                    ) : (
                      <Input
                        id="cf-account"
                        value={cfAccountId}
                        onChange={(e) => setCfAccountId(e.target.value)}
                        placeholder="Optional — auto-detected"
                        className="font-mono text-xs"
                      />
                    )}
                  </div>
                </div>

                <Button type="submit" size="sm" disabled={cfSaving}>
                  {cfSaving ? (
                    <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <CloudUpload className="mr-1.5 h-3.5 w-3.5" />
                  )}
                  Save All Variables to Cloudflare
                </Button>
              </form>

              {cfError && (
                <div className="flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive/10 p-2.5 text-xs text-destructive">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{cfError}</span>
                </div>
              )}

              {cfSavedKeys && (
                <div className="space-y-2.5 rounded-md border border-emerald-500/40 bg-emerald-500/10 p-3 text-xs">
                  <p className="inline-flex items-center gap-1.5 font-medium text-emerald-500">
                    <CheckCircle2 className="h-4 w-4" />
                    Saved {cfSavedKeys.length} variables to Worker{" "}
                    <code>{cfWorkerName}</code>!
                  </p>
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded border border-border bg-background px-2.5 py-2">
                    <span className="text-[11px] text-muted-foreground">
                      Supabase Auth Redirect URL:{" "}
                      <code className="text-foreground">
                        {values.siteUrl ? `${values.siteUrl}/**` : "https://<worker>/**"}
                      </code>
                    </span>
                    <div className="flex gap-1.5">
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        className="h-7 px-2 text-xs"
                        onClick={() =>
                          copyText("auth-redir", `${values.siteUrl}/**`)
                        }
                      >
                        {copiedId === "auth-redir" ? "Copied!" : "Copy URL"}
                      </Button>
                      <a
                        href={`${supabaseProjectBase}/auth/url-configuration`}
                        target="_blank"
                        rel="noreferrer"
                        className={buttonVariants({
                          variant: "outline",
                          size: "sm",
                        })}
                      >
                        Auth Settings
                        <ExternalLink className="ml-1 h-3 w-3" />
                      </a>
                    </div>
                  </div>
                  <a href="/login" className={buttonVariants()}>
                    Open Login Page
                  </a>
                </div>
              )}

              {/* Clean collapsible .env copy fallback */}
              <details className="group rounded-md border border-border/70 bg-background/50 px-3 py-2 text-xs">
                <summary className="flex cursor-pointer list-none items-center justify-between font-medium text-muted-foreground hover:text-foreground">
                  <span>Or copy / download .env manually (includes optional Meta secret)</span>
                  <ChevronDown className="h-4 w-4 transition-transform group-open:rotate-180" />
                </summary>
                <div className="mt-3 space-y-2.5 border-t border-border pt-3">
                  <div className="grid gap-2 sm:grid-cols-2">
                    <Input
                      type="password"
                      value={values.metaAppSecret}
                      onChange={(e) =>
                        setValues((v) => ({ ...v, metaAppSecret: e.target.value }))
                      }
                      placeholder="Optional: META_APP_SECRET"
                      className="font-mono text-xs"
                    />
                    <Input
                      value={values.siteUrl}
                      onChange={(e) =>
                        setValues((v) => ({ ...v, siteUrl: e.target.value }))
                      }
                      placeholder="NEXT_PUBLIC_SITE_URL"
                      className="font-mono text-xs"
                    />
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      onClick={() => copyText("bulk-dotenv", dotEnvContent)}
                      disabled={!dotEnvContent}
                    >
                      {copiedId === "bulk-dotenv" ? (
                        <>
                          <Check className="mr-1.5 h-3.5 w-3.5" />
                          Copied .env!
                        </>
                      ) : (
                        <>
                          <Copy className="mr-1.5 h-3.5 w-3.5" />
                          Copy .env
                        </>
                      )}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() =>
                        downloadTextFile(
                          "wacrm-cloudflare.env",
                          `${dotEnvContent}\n`,
                          "text/plain;charset=utf-8",
                        )
                      }
                      disabled={!dotEnvContent}
                    >
                      <Download className="mr-1.5 h-3.5 w-3.5" />
                      Download .env
                    </Button>
                  </div>
                  <pre className="max-h-36 overflow-auto rounded border border-border bg-background p-2.5 font-mono text-[11px] leading-relaxed text-foreground">
                    {dotEnvContent}
                  </pre>
                </div>
              </details>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

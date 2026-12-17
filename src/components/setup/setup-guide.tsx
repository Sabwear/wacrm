"use client";

import { useMemo, useState } from "react";
import {
  AlertCircle,
  Check,
  CheckCircle2,
  ClipboardPaste,
  CloudUpload,
  Copy,
  Database,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Play,
  RefreshCw,
} from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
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
  encryptionKey: string;
  cronSecret: string;
  siteUrl: string;
}

interface MigrationProgressState {
  total: number;
  appliedCount: number;
  remainingCount: number;
  done: boolean;
  nextFilename: string | null;
  lastApplied?: string[];
}

interface CfAccountOption {
  id: string;
  name: string;
}

function randomHex(bytes: number): string {
  const arr = new Uint8Array(bytes);
  crypto.getRandomValues(arr);
  return Array.from(arr, (b) => b.toString(16).padStart(2, "0")).join("");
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
  migrationCount,
  defaults,
}: {
  status: SetupStatus;
  migrationCount: number;
  defaults: SetupGuideDefaults;
}) {
  const [values, setValues] = useState<SetupEnvValues>({
    supabaseUrl: "",
    supabaseAnonKey: "",
    supabaseServiceRoleKey: "",
    encryptionKey: defaults.encryptionKey,
    cronSecret: defaults.cronSecret,
    metaAppSecret: "",
    siteUrl: defaults.siteUrl,
  });
  const [quickPaste, setQuickPaste] = useState("");
  const [onlyMissing, setOnlyMissing] = useState(
    () =>
      status.supabaseUrl ||
      status.supabaseAnonKey ||
      status.supabaseServiceRoleKey ||
      status.encryptionKey ||
      status.cronSecret ||
      status.metaAppSecret,
  );
  const [revealValues, setRevealValues] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [pasteFeedback, setPasteFeedback] = useState<string | null>(null);

  // Automatic database migration state
  const [supabaseAccessToken, setSupabaseAccessToken] = useState("");
  const [migrationRunning, setMigrationRunning] = useState(false);
  const [migrationChecking, setMigrationChecking] = useState(false);
  const [migrationState, setMigrationState] =
    useState<MigrationProgressState | null>(null);
  const [migrationError, setMigrationError] = useState<string | null>(null);
  const [copyingAllSql, setCopyingAllSql] = useState(false);

  // Direct Cloudflare variable sync state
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

  const handleQuickPasteChange = (raw: string) => {
    setQuickPaste(raw);
    const parsed = parseSupabaseEnvInput(raw);
    const keys = Object.keys(parsed) as (keyof SetupEnvValues)[];
    if (keys.length === 0) {
      setPasteFeedback(null);
      return;
    }
    setValues((prev) => ({
      ...prev,
      ...parsed,
    }));
    setPasteFeedback(
      `Detected ${keys.length} variable${keys.length === 1 ? "" : "s"}`,
    );
  };

  const entries = useMemo(() => buildEnvEntries(values, status), [values, status]);
  const dotEnvContent = useMemo(
    () => formatDotEnv(entries, { onlyMissing }),
    [entries, onlyMissing],
  );
  const projectRef = useMemo(
    () => extractSupabaseProjectRef(values.supabaseUrl),
    [values.supabaseUrl],
  );

  const readySecretsMap = useMemo(() => {
    const out: Record<string, string> = {};
    for (const entry of entries) {
      if (onlyMissing && entry.presentInWorker) continue;
      if (entry.value) {
        out[entry.key] = entry.value;
      }
    }
    return out;
  }, [entries, onlyMissing]);

  const filledCount = entries.filter((entry) => Boolean(entry.value)).length;
  const supabaseReady = Boolean(
    values.supabaseUrl.trim() && values.supabaseAnonKey.trim(),
  );

  const checkMigrationStatus = async () => {
    setMigrationError(null);
    setMigrationChecking(true);
    try {
      const res = await fetch("/api/setup/migrate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          supabaseUrl: values.supabaseUrl,
          accessToken: supabaseAccessToken,
          action: "status",
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setMigrationError(json.error ?? "Failed to check migration status.");
        return;
      }
      setMigrationState({
        total: json.total,
        appliedCount: json.appliedCount,
        remainingCount: json.remainingCount,
        done: Boolean(json.done),
        nextFilename: json.nextFilename ?? null,
      });
    } catch {
      setMigrationError("Network error while checking database migrations.");
    } finally {
      setMigrationChecking(false);
    }
  };

  const runAllMigrations = async () => {
    setMigrationError(null);
    setMigrationRunning(true);
    try {
      let done = false;
      while (!done) {
        const res = await fetch("/api/setup/migrate", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            supabaseUrl: values.supabaseUrl,
            accessToken: supabaseAccessToken,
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
          setMigrationError(json.error ?? "Failed to apply migrations.");
          break;
        }
        done = Boolean(json.done);
        setMigrationState({
          total: json.total,
          appliedCount: json.appliedCount,
          remainingCount: json.remainingCount,
          done,
          nextFilename: json.nextFilename ?? null,
          lastApplied: json.appliedNow,
        });
      }
    } catch {
      setMigrationError("Network error while applying database migrations.");
    } finally {
      setMigrationRunning(false);
    }
  };

  const copyAllSql = async () => {
    setCopyingAllSql(true);
    setMigrationError(null);
    try {
      const res = await fetch("/api/setup/migrations.sql");
      if (!res.ok) {
        setMigrationError("Could not load combined SQL script.");
        return;
      }
      const sql = await res.text();
      await navigator.clipboard.writeText(sql);
      setCopiedId("all-sql");
      setTimeout(() => {
        setCopiedId((current) => (current === "all-sql" ? null : current));
      }, 2000);
    } catch {
      setMigrationError("Failed to copy SQL script.");
    } finally {
      setCopyingAllSql(false);
    }
  };

  const saveToCloudflare = async () => {
    setCfError(null);
    setCfSavedKeys(null);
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

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4 py-10">
      <div className="w-full max-w-3xl space-y-6">
        <Card className="border-border bg-card">
          <CardHeader>
            <CardTitle className="text-2xl text-foreground">
              Easy wacrm Setup Wizard
            </CardTitle>
            <CardDescription className="text-muted-foreground">
              Complete your entire setup right from this page — no terminal or
              coding needed. Connect Supabase, run all {migrationCount} database
              migrations automatically, and save your variables to Cloudflare in
              one click.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-6">
            {/* Step 1: Supabase Credentials */}
            <div className="space-y-4 rounded-lg border border-border bg-muted/20 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-semibold text-foreground">
                    1. Connect Your Supabase Project
                  </h2>
                  <p className="text-xs text-muted-foreground">
                    Security keys are auto-generated for you. Paste your Supabase
                    details once and everything stays in your browser.
                  </p>
                </div>
                <a
                  href={`${supabaseProjectBase}/settings/api`}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-xs font-medium text-primary underline"
                >
                  Open Supabase API Settings
                  <ExternalLink className="h-3 w-3" />
                </a>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <Label
                    htmlFor="quick-paste"
                    className="inline-flex items-center gap-1.5 text-xs font-medium text-foreground"
                  >
                    <ClipboardPaste className="h-3.5 w-3.5 text-primary" />
                    Quick Paste (paste any Supabase .env snippet to auto-fill)
                  </Label>
                  {pasteFeedback && (
                    <span className="text-xs font-medium text-emerald-500">
                      {pasteFeedback}
                    </span>
                  )}
                </div>
                <Textarea
                  id="quick-paste"
                  rows={3}
                  value={quickPaste}
                  onChange={(e) => handleQuickPasteChange(e.target.value)}
                  placeholder={`NEXT_PUBLIC_SUPABASE_URL=https://xxxx.supabase.co\nNEXT_PUBLIC_SUPABASE_ANON_KEY=...\nSUPABASE_SERVICE_ROLE_KEY=...`}
                  className="font-mono text-xs"
                />
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5 sm:col-span-2">
                  <Label htmlFor="supabase-url" className="text-xs">
                    Supabase Project URL (<code>NEXT_PUBLIC_SUPABASE_URL</code>)
                  </Label>
                  <Input
                    id="supabase-url"
                    value={values.supabaseUrl}
                    onChange={(e) =>
                      setValues((v) => ({ ...v, supabaseUrl: e.target.value }))
                    }
                    placeholder="https://your-project.supabase.co"
                    className="font-mono text-xs"
                  />
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="supabase-anon" className="text-xs">
                    Supabase Anon Key (<code>NEXT_PUBLIC_SUPABASE_ANON_KEY</code>)
                  </Label>
                  <Input
                    id="supabase-anon"
                    type={revealValues ? "text" : "password"}
                    value={values.supabaseAnonKey}
                    onChange={(e) =>
                      setValues((v) => ({ ...v, supabaseAnonKey: e.target.value }))
                    }
                    placeholder="eyJ... or sb_publishable_..."
                    className="font-mono text-xs"
                  />
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="supabase-service" className="text-xs">
                    Service Role Key (<code>SUPABASE_SERVICE_ROLE_KEY</code>)
                  </Label>
                  <Input
                    id="supabase-service"
                    type={revealValues ? "text" : "password"}
                    value={values.supabaseServiceRoleKey}
                    onChange={(e) =>
                      setValues((v) => ({
                        ...v,
                        supabaseServiceRoleKey: e.target.value,
                      }))
                    }
                    placeholder="eyJ... or sb_secret_..."
                    className="font-mono text-xs"
                  />
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="meta-secret" className="text-xs">
                    Meta App Secret (optional now — needed for WhatsApp webhooks)
                  </Label>
                  <Input
                    id="meta-secret"
                    type={revealValues ? "text" : "password"}
                    value={values.metaAppSecret}
                    onChange={(e) =>
                      setValues((v) => ({ ...v, metaAppSecret: e.target.value }))
                    }
                    placeholder="From Meta Developers → App Settings"
                    className="font-mono text-xs"
                  />
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="site-url" className="text-xs">
                    Worker Public URL (<code>NEXT_PUBLIC_SITE_URL</code>)
                  </Label>
                  <Input
                    id="site-url"
                    value={values.siteUrl}
                    onChange={(e) =>
                      setValues((v) => ({ ...v, siteUrl: e.target.value }))
                    }
                    placeholder="https://watsapp.your-subdomain.workers.dev"
                    className="font-mono text-xs"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => setRevealValues((prev) => !prev)}
                  className="h-8 px-2 text-xs text-muted-foreground"
                >
                  {revealValues ? (
                    <>
                      <EyeOff className="mr-1.5 h-3.5 w-3.5" />
                      Hide values
                    </>
                  ) : (
                    <>
                      <Eye className="mr-1.5 h-3.5 w-3.5" />
                      Show values
                    </>
                  )}
                </Button>

                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    setValues((v) => ({
                      ...v,
                      encryptionKey: randomHex(32),
                      cronSecret: randomHex(32),
                    }))
                  }
                  className="h-8 text-xs"
                >
                  <KeyRound className="mr-1.5 h-3.5 w-3.5" />
                  Regenerate Encryption &amp; Cron Keys
                </Button>
              </div>
            </div>

            {/* Step 2: Run Database Migrations Without Terminal */}
            <div className="space-y-3 rounded-lg border border-border bg-muted/20 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="inline-flex items-center gap-1.5 text-sm font-semibold text-foreground">
                    <Database className="h-4 w-4 text-primary" />
                    2. Setup Database Tables Automatically ({migrationCount} migrations)
                  </h2>
                  <p className="text-xs text-muted-foreground">
                    Creates all tables, Row-Level Security policies, AI search, and
                    storage buckets directly in your Supabase project.
                  </p>
                </div>
              </div>

              <Tabs defaultValue="auto" className="w-full">
                <TabsList className="grid w-full grid-cols-2">
                  <TabsTrigger value="auto">
                    One-Click Auto Migrate (Recommended)
                  </TabsTrigger>
                  <TabsTrigger value="sql-editor">
                    Download / Copy SQL (No Token)
                  </TabsTrigger>
                </TabsList>

                <TabsContent value="auto" className="space-y-3 pt-2">
                  <div className="flex flex-wrap items-end gap-2">
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <Label htmlFor="supabase-pat" className="text-xs">
                          Supabase Personal Access Token (<code>sbp_...</code>)
                        </Label>
                        <a
                          href="https://supabase.com/dashboard/account/tokens"
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 text-[11px] font-medium text-primary underline"
                        >
                          Create Token
                          <ExternalLink className="h-3 w-3" />
                        </a>
                      </div>
                      <Input
                        id="supabase-pat"
                        type={revealValues ? "text" : "password"}
                        value={supabaseAccessToken}
                        onChange={(e) => setSupabaseAccessToken(e.target.value)}
                        placeholder="sbp_xxxxxxxxxxxxxxxxxxxxxxxx"
                        className="font-mono text-xs"
                      />
                    </div>

                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={
                        migrationChecking ||
                        migrationRunning ||
                        !values.supabaseUrl.trim() ||
                        !supabaseAccessToken.trim()
                      }
                      onClick={checkMigrationStatus}
                    >
                      {migrationChecking ? (
                        <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
                      )}
                      Check Status
                    </Button>

                    <Button
                      type="button"
                      size="sm"
                      disabled={
                        migrationRunning ||
                        migrationChecking ||
                        !values.supabaseUrl.trim() ||
                        !supabaseAccessToken.trim()
                      }
                      onClick={runAllMigrations}
                    >
                      {migrationRunning ? (
                        <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Play className="mr-1.5 h-3.5 w-3.5" />
                      )}
                      {migrationState?.done
                        ? "All Migrations Applied"
                        : "Run Migrations Automatically"}
                    </Button>
                  </div>

                  {!values.supabaseUrl.trim() && (
                    <p className="text-[11px] text-muted-foreground">
                      Enter your <strong>Supabase Project URL</strong> in Step 1 first.
                    </p>
                  )}

                  {migrationState && (
                    <div className="space-y-2 rounded-md border border-border bg-background p-3">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-medium text-foreground">
                          {migrationState.done ? (
                            <span className="inline-flex items-center gap-1.5 text-emerald-500">
                              <CheckCircle2 className="h-4 w-4" />
                              All {migrationState.total} migrations applied!
                            </span>
                          ) : (
                            `Applied ${migrationState.appliedCount} of ${migrationState.total} migrations`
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

                  {migrationError && (
                    <div className="flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive/10 p-3 text-xs text-destructive">
                      <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                      <span>{migrationError}</span>
                    </div>
                  )}
                </TabsContent>

                <TabsContent value="sql-editor" className="space-y-3 pt-2">
                  <p className="text-xs text-muted-foreground">
                    Prefer not to create an access token? Download or copy the
                    single combined SQL file, open Supabase&apos;s SQL Editor, paste
                    it, and click <strong>Run</strong>.
                  </p>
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
                      {copiedId === "all-sql" ? "Copied All SQL!" : "Copy All SQL"}
                    </Button>

                    <a
                      href="/api/setup/migrations.sql"
                      download="wacrm-migrations.sql"
                      className={buttonVariants({ variant: "outline", size: "sm" })}
                    >
                      <Download className="mr-1.5 h-3.5 w-3.5" />
                      Download wacrm-migrations.sql
                    </a>

                    <a
                      href={`${supabaseProjectBase}/sql/new`}
                      target="_blank"
                      rel="noreferrer"
                      className={buttonVariants({ variant: "outline", size: "sm" })}
                    >
                      Open Supabase SQL Editor
                      <ExternalLink className="ml-1.5 h-3.5 w-3.5" />
                    </a>
                  </div>
                </TabsContent>
              </Tabs>
            </div>

            {/* Step 3: Save All Variables to Cloudflare (No Terminal!) */}
            <div className="space-y-3 rounded-lg border border-primary/30 bg-primary/5 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="inline-flex items-center gap-1.5 text-sm font-semibold text-foreground">
                    <CloudUpload className="h-4 w-4 text-primary" />
                    3. Save All Variables to Cloudflare ({filledCount}/{entries.length}{" "}
                    ready)
                  </h2>
                  <p className="text-xs text-muted-foreground">
                    Save every variable straight to your live Cloudflare Worker in
                    1 click, or copy/download them as a bulk <code>.env</code> file.
                  </p>
                </div>
                <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-muted-foreground">
                  <input
                    type="checkbox"
                    checked={onlyMissing}
                    onChange={(e) => setOnlyMissing(e.target.checked)}
                    className="h-3.5 w-3.5 accent-primary"
                  />
                  Missing in Worker only
                </label>
              </div>

              <Tabs defaultValue="cf-auto" className="w-full">
                <TabsList className="grid w-full grid-cols-2">
                  <TabsTrigger value="cf-auto">
                    One-Click Save to Cloudflare
                  </TabsTrigger>
                  <TabsTrigger value="cf-copy">
                    Copy / Download Variables
                  </TabsTrigger>
                </TabsList>

                <TabsContent value="cf-auto" className="space-y-3 pt-2">
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="space-y-1.5 sm:col-span-2">
                      <div className="flex items-center justify-between gap-2">
                        <Label htmlFor="cf-token" className="text-xs">
                          Cloudflare API Token (use the{" "}
                          <strong>Edit Cloudflare Workers</strong> template)
                        </Label>
                        <a
                          href="https://dash.cloudflare.com/profile/api-tokens"
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 text-[11px] font-medium text-primary underline"
                        >
                          Create Cloudflare Token
                          <ExternalLink className="h-3 w-3" />
                        </a>
                      </div>
                      <Input
                        id="cf-token"
                        type={revealValues ? "text" : "password"}
                        value={cfApiToken}
                        onChange={(e) => setCfApiToken(e.target.value)}
                        placeholder="Cloudflare API token"
                        className="font-mono text-xs"
                      />
                    </div>

                    <div className="space-y-1.5">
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

                    <div className="space-y-1.5">
                      <Label htmlFor="cf-account" className="text-xs">
                        Cloudflare Account ID (auto-detected if left blank)
                      </Label>
                      {cfAccounts.length > 1 ? (
                        <select
                          id="cf-account"
                          value={cfAccountId}
                          onChange={(e) => setCfAccountId(e.target.value)}
                          className="flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 font-mono text-xs"
                        >
                          <option value="">Select Cloudflare account...</option>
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
                          placeholder="Auto-detected from token"
                          className="font-mono text-xs"
                        />
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      type="button"
                      size="sm"
                      disabled={
                        cfSaving ||
                        !cfApiToken.trim() ||
                        Object.keys(readySecretsMap).length === 0 ||
                        !supabaseReady
                      }
                      onClick={saveToCloudflare}
                    >
                      {cfSaving ? (
                        <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <CloudUpload className="mr-1.5 h-3.5 w-3.5" />
                      )}
                      Save All Variables to Cloudflare
                    </Button>

                    {!supabaseReady && (
                      <span className="text-[11px] text-muted-foreground">
                        Fill Supabase URL &amp; Anon Key in Step 1 first.
                      </span>
                    )}
                  </div>

                  {cfError && (
                    <div className="flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive/10 p-3 text-xs text-destructive">
                      <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                      <span>{cfError}</span>
                    </div>
                  )}

                  {cfSavedKeys && (
                    <div className="space-y-2 rounded-md border border-emerald-500/40 bg-emerald-500/10 p-3 text-xs">
                      <p className="inline-flex items-center gap-1.5 font-medium text-emerald-500">
                        <CheckCircle2 className="h-4 w-4" />
                        Saved {cfSavedKeys.length} variables to Worker{" "}
                        <code>{cfWorkerName}</code>!
                      </p>
                      <p className="text-muted-foreground">
                        Make sure Step 4 (Supabase Auth URLs) is saved, then click
                        below to open login.
                      </p>
                      <Button
                        type="button"
                        size="sm"
                        onClick={() => {
                          window.location.href = "/login";
                        }}
                      >
                        Open Login Page
                      </Button>
                    </div>
                  )}
                </TabsContent>

                <TabsContent value="cf-copy" className="space-y-3 pt-2">
                  <div className="flex flex-wrap gap-2">
                    <Button
                      type="button"
                      size="sm"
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
                          Copy .env (All at Once)
                        </>
                      )}
                    </Button>

                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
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

                  <pre className="max-h-40 overflow-auto rounded-md border border-border bg-background p-3 font-mono text-[11px] leading-relaxed text-foreground">
                    {dotEnvContent || "# All variables are already configured."}
                  </pre>

                  <div className="space-y-2 pt-1">
                    {entries.map((entry) => (
                      <div
                        key={entry.key}
                        className="flex flex-col gap-2 rounded-lg border border-border bg-background/80 px-3 py-2 sm:flex-row sm:items-center sm:justify-between"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <code className="text-xs font-semibold text-foreground">
                              {entry.key}
                            </code>
                            {entry.presentInWorker ? (
                              <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-500">
                                <CheckCircle2 className="h-3.5 w-3.5" />
                                Set
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 text-[11px] font-medium text-amber-500">
                                <AlertCircle className="h-3.5 w-3.5" />
                                Missing
                              </span>
                            )}
                            {!entry.required && (
                              <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
                                optional
                              </span>
                            )}
                          </div>
                          <p className="mt-0.5 text-[11px] text-muted-foreground">
                            {entry.description}
                          </p>
                        </div>

                        <div className="flex shrink-0 items-center gap-1.5">
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className="h-7 px-2.5 text-[11px]"
                            onClick={() => copyText(`name:${entry.key}`, entry.key)}
                          >
                            {copiedId === `name:${entry.key}` ? (
                              <>
                                <Check className="mr-1 h-3 w-3 text-emerald-500" />
                                Name Copied
                              </>
                            ) : (
                              <>
                                <Copy className="mr-1 h-3 w-3" />
                                Copy Name
                              </>
                            )}
                          </Button>

                          <Button
                            type="button"
                            size="sm"
                            variant="secondary"
                            disabled={!entry.value}
                            className="h-7 px-2.5 text-[11px]"
                            onClick={() => copyText(`val:${entry.key}`, entry.value)}
                          >
                            {copiedId === `val:${entry.key}` ? (
                              <>
                                <Check className="mr-1 h-3 w-3 text-emerald-500" />
                                Value Copied
                              </>
                            ) : (
                              <>
                                <Copy className="mr-1 h-3 w-3" />
                                Copy Value
                              </>
                            )}
                          </Button>
                        </div>
                      </div>
                    ))}
                  </div>
                </TabsContent>
              </Tabs>
            </div>

            {/* Step 4: Supabase Auth Redirect URLs */}
            <div className="space-y-3 rounded-lg border border-border bg-muted/20 p-4 text-xs text-muted-foreground">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="font-semibold text-foreground">
                  4. Set Supabase Auth Redirect URLs &amp; Launch
                </p>
                <a
                  href={`${supabaseProjectBase}/auth/url-configuration`}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-xs font-medium text-primary underline"
                >
                  Open Supabase Auth URL Settings
                  <ExternalLink className="h-3 w-3" />
                </a>
              </div>

              <div className="grid gap-2 sm:grid-cols-2">
                <div className="flex items-center justify-between gap-2 rounded-md border border-border bg-background px-3 py-2">
                  <div className="min-w-0">
                    <div className="text-[10px] uppercase text-muted-foreground">
                      Site URL
                    </div>
                    <code className="block truncate text-[11px] text-foreground">
                      {values.siteUrl || "https://<your-worker-url>"}
                    </code>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="h-7 shrink-0 px-2 text-xs"
                    disabled={!values.siteUrl}
                    onClick={() => copyText("auth-site", values.siteUrl)}
                  >
                    {copiedId === "auth-site" ? (
                      <Check className="h-3.5 w-3.5 text-emerald-500" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
                  </Button>
                </div>

                <div className="flex items-center justify-between gap-2 rounded-md border border-border bg-background px-3 py-2">
                  <div className="min-w-0">
                    <div className="text-[10px] uppercase text-muted-foreground">
                      Redirect URL
                    </div>
                    <code className="block truncate text-[11px] text-foreground">
                      {(values.siteUrl || "https://<your-worker-url>") + "/**"}
                    </code>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="h-7 shrink-0 px-2 text-xs"
                    disabled={!values.siteUrl}
                    onClick={() =>
                      copyText("auth-redir", `${values.siteUrl}/**`)
                    }
                  >
                    {copiedId === "auth-redir" ? (
                      <Check className="h-3.5 w-3.5 text-emerald-500" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
                  </Button>
                </div>
              </div>

              <div className="pt-1">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    window.location.href = "/login";
                  }}
                >
                  <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
                  Reload &amp; Open App
                </Button>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

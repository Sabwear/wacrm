"use client";

import { useMemo, useState } from "react";
import {
  AlertCircle,
  Check,
  CheckCircle2,
  ClipboardPaste,
  Copy,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  KeyRound,
  RefreshCw,
  Terminal,
} from "lucide-react";
import { Button } from "@/components/ui/button";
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
  formatWranglerSecretsJson,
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
  defaults,
}: {
  status: SetupStatus;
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
    setPasteFeedback(`Detected ${keys.length} variable${keys.length === 1 ? "" : "s"}`);
  };

  const entries = useMemo(() => buildEnvEntries(values, status), [values, status]);
  const dotEnvContent = useMemo(
    () => formatDotEnv(entries, { onlyMissing }),
    [entries, onlyMissing],
  );
  const secretsJsonContent = useMemo(
    () => formatWranglerSecretsJson(entries, { onlyMissing }),
    [entries, onlyMissing],
  );
  const projectRef = useMemo(
    () => extractSupabaseProjectRef(values.supabaseUrl),
    [values.supabaseUrl],
  );

  const migrationCommand = projectRef
    ? `npx supabase link --project-ref ${projectRef} && npx supabase db push`
    : "npx supabase link --project-ref <your-project-ref> && npx supabase db push";

  const bulkWranglerCommand = "npx wrangler secret bulk wacrm-secrets.json --name watsapp";
  const filledCount = entries.filter((entry) => Boolean(entry.value)).length;

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4 py-10">
      <div className="w-full max-w-3xl space-y-6">
        <Card className="border-border bg-card">
          <CardHeader>
            <CardTitle className="text-2xl text-foreground">
              Fast wacrm Cloudflare Setup
            </CardTitle>
            <CardDescription className="text-muted-foreground">
              Paste your Supabase details once below. Required encryption and cron
              keys are generated automatically, and you can copy or download all
              variables at once for Cloudflare Workers.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-6">
            {/* Step 1: Quick Fill */}
            <div className="space-y-4 rounded-lg border border-border bg-muted/20 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-semibold text-foreground">
                    1. Enter or Paste Your Supabase Credentials
                  </h2>
                  <p className="text-xs text-muted-foreground">
                    Everything stays in your browser — nothing is sent until you paste
                    or upload it to Cloudflare.
                  </p>
                </div>
                <a
                  href="https://supabase.com/dashboard/project/_/settings/api"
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
                    Smart Paste (optional — paste any Supabase .env snippet)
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
                    Meta App Secret (<code>META_APP_SECRET</code>, optional for login)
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

            {/* Step 2: Bulk Copy or Download */}
            <div className="space-y-3 rounded-lg border border-primary/30 bg-primary/5 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-semibold text-foreground">
                    2. Bulk Copy or Download ({filledCount}/{entries.length} ready)
                  </h2>
                  <p className="text-xs text-muted-foreground">
                    Paste <code>.env</code> into Cloudflare&apos;s bulk{" "}
                    <strong>.env editor</strong> (Build variables or Variables &amp;
                    Secrets), or upload all secrets with 1 Wrangler command.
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

                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    downloadTextFile(
                      "wacrm-secrets.json",
                      `${secretsJsonContent}\n`,
                      "application/json;charset=utf-8",
                    )
                  }
                  disabled={secretsJsonContent === "{}"}
                >
                  <Download className="mr-1.5 h-3.5 w-3.5" />
                  Download wacrm-secrets.json
                </Button>
              </div>

              <pre className="max-h-44 overflow-auto rounded-md border border-border bg-background p-3 font-mono text-[11px] leading-relaxed text-foreground">
                {dotEnvContent || "# All variables are already configured."}
              </pre>

              <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-background px-3 py-2">
                <div className="flex min-w-0 items-center gap-2">
                  <Terminal className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                  <code className="truncate text-[11px] text-foreground">
                    {bulkWranglerCommand}
                  </code>
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-7 shrink-0 px-2 text-xs"
                  onClick={() => copyText("wrangler-cmd", bulkWranglerCommand)}
                >
                  {copiedId === "wrangler-cmd" ? (
                    <>
                      <Check className="mr-1 h-3.5 w-3.5 text-emerald-500" />
                      Copied
                    </>
                  ) : (
                    <>
                      <Copy className="mr-1 h-3.5 w-3.5" />
                      Copy CLI
                    </>
                  )}
                </Button>
              </div>
            </div>

            {/* Step 3: Per-variable 1-click copy */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold text-foreground">
                  3. Or Copy Each Variable One by One
                </h2>
                <span className="text-[11px] text-muted-foreground">
                  Cloudflare → Workers &amp; Pages → watsapp → Settings → Variables and Secrets
                </span>
              </div>

              <div className="space-y-2">
                {entries.map((entry) => (
                  <div
                    key={entry.key}
                    className="flex flex-col gap-2 rounded-lg border border-border bg-muted/30 px-3.5 py-2.5 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <code className="text-xs font-semibold text-foreground">
                          {entry.key}
                        </code>
                        {entry.presentInWorker ? (
                          <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-500">
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            Set in Worker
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
                      {entry.value && (
                        <p className="mt-1 truncate font-mono text-[11px] text-foreground/80">
                          {revealValues ||
                          entry.key === "NEXT_PUBLIC_SUPABASE_URL" ||
                          entry.key === "NEXT_PUBLIC_SITE_URL"
                            ? entry.value
                            : `${entry.value.slice(0, 6)}••••••••••••${entry.value.slice(-4)}`}
                        </p>
                      )}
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
            </div>

            {/* Step 4: Supabase DB + Reload */}
            <div className="space-y-2 rounded-lg border border-border bg-muted/20 p-4 text-xs text-muted-foreground">
              <p className="font-semibold text-foreground">
                4. Apply Database Migrations &amp; Finish
              </p>
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-background px-3 py-2">
                <code className="truncate text-[11px] text-foreground">
                  {migrationCommand}
                </code>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-7 shrink-0 px-2 text-xs"
                  onClick={() => copyText("migrate-cmd", migrationCommand)}
                >
                  {copiedId === "migrate-cmd" ? (
                    <>
                      <Check className="mr-1 h-3.5 w-3.5 text-emerald-500" />
                      Copied
                    </>
                  ) : (
                    <>
                      <Copy className="mr-1 h-3.5 w-3.5" />
                      Copy SQL Push
                    </>
                  )}
                </Button>
              </div>
              <ol className="list-decimal space-y-1 pl-4 pt-1">
                <li>
                  In Supabase → <strong>Authentication → URL Configuration</strong>,
                  set <strong>Site URL</strong> to{" "}
                  <code className="text-foreground">
                    {values.siteUrl || "https://<your-worker-url>"}
                  </code>{" "}
                  and add{" "}
                  <code className="text-foreground">
                    {(values.siteUrl || "https://<your-worker-url>") + "/**"}
                  </code>{" "}
                  to <strong>Redirect URLs</strong>.
                </li>
                <li>
                  Once variables are saved in Cloudflare, reload this page — it will
                  automatically send you to{" "}
                  <code className="text-foreground">/login</code>.
                </li>
              </ol>
              <div className="pt-2">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => window.location.reload()}
                >
                  <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
                  Reload &amp; Check Configuration
                </Button>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

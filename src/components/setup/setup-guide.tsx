"use client";

import { useState } from "react";
import { CheckCircle2, AlertCircle, Copy, Check, KeyRound, ExternalLink } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

export interface SetupStatus {
  supabaseUrl: boolean;
  supabaseAnonKey: boolean;
  supabaseServiceRoleKey: boolean;
  encryptionKey: boolean;
  metaAppSecret: boolean;
  cronSecret: boolean;
}

function randomHex(bytes: number): string {
  const arr = new Uint8Array(bytes);
  crypto.getRandomValues(arr);
  return Array.from(arr, (b) => b.toString(16).padStart(2, "0")).join("");
}

function EnvRow({
  name,
  present,
  required = true,
  description,
}: {
  name: string;
  present: boolean;
  required?: boolean;
  description: string;
}) {
  return (
    <div className="flex items-start justify-between gap-3 rounded-lg border border-border bg-muted/40 px-3.5 py-2.5">
      <div className="min-w-0">
        <div className="flex items-center gap-2">
          <code className="text-xs font-semibold text-foreground">{name}</code>
          {!required && (
            <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
              optional
            </span>
          )}
        </div>
        <p className="mt-0.5 text-xs text-muted-foreground">{description}</p>
      </div>
      <div className="flex shrink-0 items-center gap-1.5 text-xs font-medium">
        {present ? (
          <span className="inline-flex items-center gap-1 text-emerald-500">
            <CheckCircle2 className="h-4 w-4" />
            Set
          </span>
        ) : (
          <span className="inline-flex items-center gap-1 text-amber-500">
            <AlertCircle className="h-4 w-4" />
            Missing
          </span>
        )}
      </div>
    </div>
  );
}

export function SetupGuide({ status }: { status: SetupStatus }) {
  const [generatedEncryptionKey, setGeneratedEncryptionKey] = useState<string>("");
  const [generatedCronSecret, setGeneratedCronSecret] = useState<string>("");
  const [copiedField, setCopiedField] = useState<string | null>(null);

  const copyValue = async (field: string, value: string) => {
    await navigator.clipboard.writeText(value);
    setCopiedField(field);
    setTimeout(() => setCopiedField(null), 2000);
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4 py-10">
      <div className="w-full max-w-2xl space-y-6">
        <Card className="border-border bg-card">
          <CardHeader>
            <CardTitle className="text-2xl text-foreground">
              Finish wacrm Cloudflare Setup
            </CardTitle>
            <CardDescription className="text-muted-foreground">
              Your Cloudflare Worker is running. Connect a free Supabase project
              and add the required environment variables in Cloudflare to unlock
              login, database, auth, and media storage.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-6">
            <div className="rounded-lg border border-border bg-muted/30 p-4 text-sm text-muted-foreground">
              <p className="font-medium text-foreground">
                Why isn&apos;t Cloudflare D1 used automatically?
              </p>
              <p className="mt-1">
                wacrm uses 68 Supabase Postgres migrations (Row-Level Security,
                SQL RPCs, pgvector/full-text search), Supabase Auth, Supabase
                Realtime, and Supabase Storage buckets. You can create a{" "}
                <strong className="text-foreground">free Supabase project</strong>{" "}
                at{" "}
                <a
                  href="https://supabase.com/dashboard"
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-primary underline"
                >
                  supabase.com/dashboard
                  <ExternalLink className="h-3 w-3" />
                </a>{" "}
                (no credit card required).
              </p>
            </div>

            <div className="space-y-2">
              <h2 className="text-sm font-semibold text-foreground">
                1. Environment Variables Status (Cloudflare → Settings → Variables and Secrets)
              </h2>
              <div className="space-y-2">
                <EnvRow
                  name="NEXT_PUBLIC_SUPABASE_URL"
                  present={status.supabaseUrl}
                  description="Supabase Project Settings → API → Project URL"
                />
                <EnvRow
                  name="NEXT_PUBLIC_SUPABASE_ANON_KEY"
                  present={status.supabaseAnonKey}
                  description="Supabase Project Settings → API → anon / publishable key"
                />
                <EnvRow
                  name="SUPABASE_SERVICE_ROLE_KEY"
                  present={status.supabaseServiceRoleKey}
                  description="Supabase Project Settings → API → service_role secret key"
                />
                <EnvRow
                  name="ENCRYPTION_KEY"
                  present={status.encryptionKey}
                  description="64-char hex key used to encrypt stored WhatsApp/AI tokens"
                />
                <EnvRow
                  name="META_APP_SECRET"
                  present={status.metaAppSecret}
                  description="Meta Developers → App Settings → Basic → App Secret"
                />
                <EnvRow
                  name="AUTOMATION_CRON_SECRET"
                  present={status.cronSecret}
                  required={false}
                  description="Random secret to activate the built-in 5-minute Worker Cron Trigger"
                />
              </div>
            </div>

            <div className="space-y-3 rounded-lg border border-border p-4">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-foreground">
                    2. Generate Ready-to-Paste Keys
                  </h3>
                  <p className="text-xs text-muted-foreground">
                    Generated locally in your browser using crypto.getRandomValues.
                  </p>
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setGeneratedEncryptionKey(randomHex(32));
                    setGeneratedCronSecret(randomHex(32));
                  }}
                >
                  <KeyRound className="mr-1.5 h-3.5 w-3.5" />
                  Generate Keys
                </Button>
              </div>

              {generatedEncryptionKey && (
                <div className="space-y-2 pt-1">
                  <div className="flex items-center justify-between gap-2 rounded bg-muted px-3 py-2">
                    <div className="min-w-0">
                      <div className="text-[11px] font-medium text-muted-foreground">
                        ENCRYPTION_KEY
                      </div>
                      <code className="block truncate text-xs text-foreground">
                        {generatedEncryptionKey}
                      </code>
                    </div>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onClick={() =>
                        copyValue("encryption", generatedEncryptionKey)
                      }
                    >
                      {copiedField === "encryption" ? (
                        <Check className="h-4 w-4 text-emerald-500" />
                      ) : (
                        <Copy className="h-4 w-4" />
                      )}
                    </Button>
                  </div>

                  <div className="flex items-center justify-between gap-2 rounded bg-muted px-3 py-2">
                    <div className="min-w-0">
                      <div className="text-[11px] font-medium text-muted-foreground">
                        AUTOMATION_CRON_SECRET
                      </div>
                      <code className="block truncate text-xs text-foreground">
                        {generatedCronSecret}
                      </code>
                    </div>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onClick={() => copyValue("cron", generatedCronSecret)}
                    >
                      {copiedField === "cron" ? (
                        <Check className="h-4 w-4 text-emerald-500" />
                      ) : (
                        <Copy className="h-4 w-4" />
                      )}
                    </Button>
                  </div>
                </div>
              )}
            </div>

            <div className="space-y-1.5 text-xs text-muted-foreground">
              <p className="font-semibold text-foreground">3. Final Steps</p>
              <ol className="list-decimal space-y-1 pl-4">
                <li>
                  Run the SQL migrations under{" "}
                  <code className="text-foreground">supabase/migrations/</code> on
                  your Supabase project (e.g.{" "}
                  <code className="text-foreground">npx supabase db push</code>).
                </li>
                <li>
                  In Cloudflare Dashboard → <strong>Workers &amp; Pages → watsapp → Settings → Variables and Secrets</strong>, add the variables above (also add{" "}
                  <code className="text-foreground">NEXT_PUBLIC_SUPABASE_URL</code> and{" "}
                  <code className="text-foreground">NEXT_PUBLIC_SUPABASE_ANON_KEY</code> under{" "}
                  <strong>Settings → Build → Build variables and secrets</strong>).
                </li>
                <li>
                  In Supabase → <strong>Authentication → URL Configuration</strong>, set{" "}
                  <strong>Site URL</strong> to this Worker URL and add{" "}
                  <code className="text-foreground">https://&lt;your-worker-url&gt;/**</code> to{" "}
                  <strong>Redirect URLs</strong>.
                </li>
                <li>
                  Reload this page — once configured, it will redirect directly to{" "}
                  <code className="text-foreground">/login</code>.
                </li>
              </ol>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

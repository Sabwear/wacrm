export interface SetupStatus {
  supabaseUrl: boolean;
  supabaseAnonKey: boolean;
  supabaseServiceRoleKey: boolean;
  encryptionKey: boolean;
  metaAppSecret: boolean;
  cronSecret: boolean;
  siteUrl?: boolean;
}

export interface SetupEnvValues {
  supabaseUrl: string;
  supabaseAnonKey: string;
  supabaseServiceRoleKey: string;
  encryptionKey: string;
  cronSecret: string;
  metaAppSecret: string;
  siteUrl: string;
}

export interface SetupEnvEntry {
  key: string;
  value: string;
  placeholder: string;
  required: boolean;
  presentInWorker: boolean;
  description: string;
}

function unquoteEnvValue(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.length >= 2) {
    const first = trimmed[0];
    const last = trimmed[trimmed.length - 1];
    if ((first === '"' && last === '"') || (first === "'" && last === "'")) {
      return trimmed.slice(1, -1);
    }
  }
  return trimmed;
}

/**
 * Parses pasted `.env` snippets (e.g. from Supabase Connect or `.env.local`)
 * and returns any recognized fields.
 */
export function parseSupabaseEnvInput(raw: string): Partial<SetupEnvValues> {
  const parsed: Partial<SetupEnvValues> = {};
  const lines = raw.split(/\r?\n/);

  for (const originalLine of lines) {
    const trimmed = originalLine.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;

    const line = trimmed.startsWith("export ") ? trimmed.slice(7).trim() : trimmed;
    const eqIndex = line.indexOf("=");
    if (eqIndex <= 0) {
      if (
        trimmed.startsWith("https://") &&
        trimmed.includes(".supabase.co") &&
        !parsed.supabaseUrl
      ) {
        parsed.supabaseUrl = trimmed.replace(/\/+$/, "");
      }
      continue;
    }

    const key = line.slice(0, eqIndex).trim().toUpperCase();
    const val = unquoteEnvValue(line.slice(eqIndex + 1));
    if (!val) continue;

    switch (key) {
      case "NEXT_PUBLIC_SUPABASE_URL":
      case "SUPABASE_URL":
        parsed.supabaseUrl = val.replace(/\/+$/, "");
        break;
      case "NEXT_PUBLIC_SUPABASE_ANON_KEY":
      case "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_DEFAULT_KEY":
      case "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY":
      case "SUPABASE_ANON_KEY":
      case "SUPABASE_PUBLISHABLE_KEY":
        parsed.supabaseAnonKey = val;
        break;
      case "SUPABASE_SERVICE_ROLE_KEY":
      case "SUPABASE_SECRET_KEY":
        parsed.supabaseServiceRoleKey = val;
        break;
      case "ENCRYPTION_KEY":
        parsed.encryptionKey = val;
        break;
      case "AUTOMATION_CRON_SECRET":
        parsed.cronSecret = val;
        break;
      case "META_APP_SECRET":
        parsed.metaAppSecret = val;
        break;
      case "NEXT_PUBLIC_SITE_URL":
        parsed.siteUrl = val.replace(/\/+$/, "");
        break;
    }
  }

  return parsed;
}

export function extractSupabaseProjectRef(url: string): string | null {
  const trimmed = url.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    const match = /^([a-z0-9-]+)\.supabase\.co$/i.exec(parsed.hostname);
    return match ? match[1] : null;
  } catch {
    return null;
  }
}

export function buildEnvEntries(
  values: SetupEnvValues,
  status: SetupStatus,
): SetupEnvEntry[] {
  return [
    {
      key: "NEXT_PUBLIC_SUPABASE_URL",
      value: values.supabaseUrl.trim().replace(/\/+$/, ""),
      placeholder: "https://your-project.supabase.co",
      required: true,
      presentInWorker: status.supabaseUrl,
      description: "Supabase Project Settings → API → Project URL",
    },
    {
      key: "NEXT_PUBLIC_SUPABASE_ANON_KEY",
      value: values.supabaseAnonKey.trim(),
      placeholder: "your-supabase-anon-or-publishable-key",
      required: true,
      presentInWorker: status.supabaseAnonKey,
      description:
        "Supabase Project Settings → API → anon / publishable key",
    },
    {
      key: "SUPABASE_SERVICE_ROLE_KEY",
      value: values.supabaseServiceRoleKey.trim(),
      placeholder: "your-supabase-service-role-key",
      required: true,
      presentInWorker: status.supabaseServiceRoleKey,
      description:
        "Supabase Project Settings → API → service_role secret key",
    },
    {
      key: "ENCRYPTION_KEY",
      value: values.encryptionKey.trim(),
      placeholder: "64-char-hex-aes-256-key",
      required: true,
      presentInWorker: status.encryptionKey,
      description:
        "Auto-generated 64-char hex key for WhatsApp & AI token encryption",
    },
    {
      key: "AUTOMATION_CRON_SECRET",
      value: values.cronSecret.trim(),
      placeholder: "random-cron-secret",
      required: false,
      presentInWorker: status.cronSecret,
      description:
        "Auto-generated secret enabling Cloudflare's 5-min Cron Trigger",
    },
    {
      key: "META_APP_SECRET",
      value: values.metaAppSecret.trim(),
      placeholder: "your-meta-app-secret",
      required: false,
      presentInWorker: status.metaAppSecret,
      description:
        "Meta Developers → App Settings → Basic → App Secret (needed for WhatsApp webhooks)",
    },
    {
      key: "NEXT_PUBLIC_SITE_URL",
      value: values.siteUrl.trim().replace(/\/+$/, ""),
      placeholder: "https://watsapp.your-subdomain.workers.dev",
      required: false,
      presentInWorker: Boolean(status.siteUrl),
      description:
        "Public HTTPS URL of this Worker for invite links & auth redirects",
    },
  ];
}

function formatDotEnvValue(value: string): string {
  if (/[\s#"'\n\r]/.test(value)) {
    return JSON.stringify(value);
  }
  return value;
}

export function formatDotEnv(
  entries: SetupEnvEntry[],
  options: { onlyMissing?: boolean } = {},
): string {
  const onlyMissing = options.onlyMissing ?? false;
  const filtered = onlyMissing
    ? entries.filter((entry) => !entry.presentInWorker)
    : entries;

  const lines: string[] = [];
  for (const entry of filtered) {
    if (entry.value) {
      lines.push(`${entry.key}=${formatDotEnvValue(entry.value)}`);
    } else if (entry.required) {
      lines.push(`# ${entry.key}=${entry.placeholder}`);
    }
  }
  return lines.join("\n");
}

export function formatWranglerSecretsJson(
  entries: SetupEnvEntry[],
  options: { onlyMissing?: boolean } = {},
): string {
  const onlyMissing = options.onlyMissing ?? false;
  const out: Record<string, string> = {};
  for (const entry of entries) {
    if (onlyMissing && entry.presentInWorker) continue;
    if (entry.value) {
      out[entry.key] = entry.value;
    }
  }
  return JSON.stringify(out, null, 2);
}

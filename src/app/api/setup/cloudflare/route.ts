import { connection, NextResponse } from "next/server";
import { ALLOWED_SETUP_ENV_KEYS, isSetupCompleted } from "@/lib/setup/guard";

interface CloudflareRequestBody {
  apiToken?: unknown;
  accountId?: unknown;
  workerName?: unknown;
  action?: unknown;
  secrets?: unknown;
}

interface CfAccountItem {
  id?: string;
  name?: string;
}

interface CfApiEnvelope<T> {
  success?: boolean;
  errors?: Array<{ code?: number; message?: string }>;
  result?: T;
}

class CloudflareApiError extends Error {
  status: number;

  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

async function cfRequest<T>(
  path: string,
  apiToken: string,
  init?: RequestInit,
): Promise<T> {
  const res = await fetch(`https://api.cloudflare.com/client/v4${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${apiToken}`,
      ...(init?.headers ?? {}),
    },
  });

  const text = await res.text();
  let json: CfApiEnvelope<T> | null = null;
  try {
    json = text ? (JSON.parse(text) as CfApiEnvelope<T>) : null;
  } catch {
    json = null;
  }

  if (!res.ok || json?.success === false) {
    if (res.status === 401 || res.status === 403) {
      throw new CloudflareApiError(
        "Cloudflare API token was rejected or lacks Workers Scripts Edit permission.",
        res.status,
      );
    }
    const errMsg =
      json?.errors
        ?.map((e) => e.message)
        .filter(Boolean)
        .join("; ") ||
      text ||
      `Cloudflare API error (${res.status})`;
    throw new CloudflareApiError(errMsg, res.status >= 400 ? res.status : 500);
  }

  return json?.result as T;
}

async function fetchAccounts(apiToken: string) {
  const result = await cfRequest<CfAccountItem[]>(
    "/accounts?per_page=20",
    apiToken,
  );
  if (!Array.isArray(result)) return [];
  return result
    .filter((a) => typeof a?.id === "string" && typeof a?.name === "string")
    .map((a) => ({ id: a.id as string, name: a.name as string }));
}

export async function POST(req: Request) {
  await connection();

  if (isSetupCompleted()) {
    return NextResponse.json(
      { error: "Setup is already completed." },
      { status: 403 },
    );
  }

  let body: CloudflareRequestBody;
  try {
    body = (await req.json()) as CloudflareRequestBody;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const apiToken =
    typeof body.apiToken === "string" ? body.apiToken.trim() : "";
  const rawAccountId =
    typeof body.accountId === "string" ? body.accountId.trim() : "";
  const rawWorkerName =
    typeof body.workerName === "string" ? body.workerName.trim() : "";
  const workerName = rawWorkerName || "watsapp";
  const action = body.action === "save-secrets" ? "save-secrets" : "detect";

  if (!apiToken) {
    return NextResponse.json(
      { error: "Cloudflare API Token is required." },
      { status: 400 },
    );
  }

  if (rawAccountId && !/^[a-f0-9]{32}$/i.test(rawAccountId)) {
    return NextResponse.json(
      {
        error:
          "Cloudflare Account ID must be a 32-character hex ID (found in your Cloudflare Dashboard URL).",
      },
      { status: 400 },
    );
  }

  if (!/^[a-z0-9][a-z0-9_-]{0,62}$/i.test(workerName)) {
    return NextResponse.json(
      { error: "Enter a valid Cloudflare Worker name." },
      { status: 400 },
    );
  }

  try {
    if (action === "detect") {
      const accounts = await fetchAccounts(apiToken);
      return NextResponse.json({ ok: true, accounts });
    }

    let accountId = rawAccountId;
    if (!accountId) {
      let accounts: Array<{ id: string; name: string }> = [];
      try {
        accounts = await fetchAccounts(apiToken);
      } catch {
        return NextResponse.json(
          {
            error:
              "Could not auto-detect your Cloudflare Account ID from this token. Paste your 32-character Account ID (visible in dash.cloudflare.com/<ACCOUNT_ID>) and try again.",
          },
          { status: 400 },
        );
      }
      if (accounts.length === 1) {
        accountId = accounts[0].id;
      } else if (accounts.length > 1) {
        return NextResponse.json(
          {
            error:
              "Multiple Cloudflare accounts found for this token — please select an account first.",
            accounts,
          },
          { status: 400 },
        );
      } else {
        return NextResponse.json(
          {
            error:
              "No Cloudflare accounts returned for this token. Paste your 32-character Account ID manually.",
          },
          { status: 400 },
        );
      }
    }

    const inputSecrets =
      body.secrets && typeof body.secrets === "object"
        ? (body.secrets as Record<string, unknown>)
        : {};

    const payloadSecrets: Record<
      string,
      { name: string; text: string; type: "secret_text" }
    > = {};
    const savedKeys: string[] = [];

    for (const [key, value] of Object.entries(inputSecrets)) {
      if (!ALLOWED_SETUP_ENV_KEYS.has(key)) continue;
      if (typeof value !== "string") continue;
      const trimmed = value.trim();
      if (!trimmed) continue;
      payloadSecrets[key] = {
        name: key,
        text: trimmed,
        type: "secret_text",
      };
      savedKeys.push(key);
    }

    if (savedKeys.length === 0) {
      return NextResponse.json(
        { error: "Provide at least one setup variable to save." },
        { status: 400 },
      );
    }

    await cfRequest(
      `/accounts/${encodeURIComponent(accountId)}/workers/scripts/${encodeURIComponent(workerName)}/secrets-bulk`,
      apiToken,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/merge-patch+json" },
        body: JSON.stringify({ secrets: payloadSecrets }),
      },
    );

    return NextResponse.json({
      ok: true,
      accountId,
      workerName,
      savedKeys,
    });
  } catch (err) {
    const status = err instanceof CloudflareApiError ? err.status : 500;
    const message =
      err instanceof Error
        ? err.message
        : "Could not communicate with Cloudflare API.";
    return NextResponse.json({ error: message }, { status });
  }
}

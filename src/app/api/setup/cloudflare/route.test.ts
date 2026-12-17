import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/server")>()),
  connection: async () => {},
}));

describe("POST /api/setup/cloudflare", () => {
  const originalUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const originalAnon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  beforeEach(() => {
    delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    if (originalUrl === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    else process.env.NEXT_PUBLIC_SUPABASE_URL = originalUrl;
    if (originalAnon === undefined)
      delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    else process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = originalAnon;
  });

  it("blocks access with 403 once setup is completed", async () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://demo.supabase.co";
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon";
    const { POST } = await import("./route");
    const res = await POST(
      new Request("https://app.test/api/setup/cloudflare", {
        method: "POST",
        body: JSON.stringify({ apiToken: "cf-tok", action: "detect" }),
      }),
    );
    expect(res.status).toBe(403);
  });

  it("auto-detects single Cloudflare account and saves allowlisted secrets", async () => {
    const acctId = "0123456789abcdef0123456789abcdef";
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            success: true,
            result: [{ id: acctId, name: "Main Account" }],
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ success: true, result: {} }), {
          status: 200,
        }),
      );
    vi.stubGlobal("fetch", fetchMock);

    const { POST } = await import("./route");
    const res = await POST(
      new Request("https://app.test/api/setup/cloudflare", {
        method: "POST",
        body: JSON.stringify({
          apiToken: "cf-tok",
          workerName: "watsapp",
          action: "save-secrets",
          secrets: {
            NEXT_PUBLIC_SUPABASE_URL: "https://proj.supabase.co",
            NEXT_PUBLIC_SUPABASE_ANON_KEY: "anon-key",
            ARBITRARY_DISALLOWED_KEY: "nope",
          },
        }),
      }),
    );

    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json).toEqual({
      ok: true,
      accountId: acctId,
      workerName: "watsapp",
      savedKeys: ["NEXT_PUBLIC_SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_ANON_KEY"],
    });

    const [patchUrl, patchInit] = fetchMock.mock.calls[1];
    expect(patchUrl).toBe(
      `https://api.cloudflare.com/client/v4/accounts/${acctId}/workers/scripts/watsapp/secrets-bulk`,
    );
    expect(patchInit.method).toBe("PATCH");
    const sent = JSON.parse(patchInit.body as string);
    expect(Object.keys(sent.secrets)).toEqual([
      "NEXT_PUBLIC_SUPABASE_URL",
      "NEXT_PUBLIC_SUPABASE_ANON_KEY",
    ]);
  });
});

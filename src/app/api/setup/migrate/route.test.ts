import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/server")>()),
  connection: async () => {},
}));

vi.mock("@/lib/setup/migrations.generated", () => ({
  BUNDLED_MIGRATIONS: [
    {
      version: "001",
      name: "001_initial",
      filename: "001_initial.sql",
      sql: "CREATE TABLE IF NOT EXISTS t1 (id int);",
    },
    {
      version: "002",
      name: "002_second",
      filename: "002_second.sql",
      sql: "CREATE TABLE IF NOT EXISTS t2 (id int);",
    },
  ],
}));

describe("POST /api/setup/migrate", () => {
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

  it("blocks access with 403 once setup and database tables are completed", async () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://demo.supabase.co";
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon";
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValueOnce(new Response("[]", { status: 200 })),
    );
    const { POST } = await import("./route");
    const res = await POST(
      new Request("https://app.test/api/setup/migrate", {
        method: "POST",
        body: JSON.stringify({
          supabaseUrl: "https://demo.supabase.co",
          accessToken: "sbp_123",
          action: "status",
        }),
      }),
    );
    expect(res.status).toBe(403);
  });

  it("allows migration status when env is set but public.profiles is missing", async () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://proj123.supabase.co";
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon";
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            code: "PGRST205",
            message: "Could not find the table 'public.profiles' in the schema cache",
          }),
          { status: 404 },
        ),
      )
      .mockResolvedValueOnce(new Response("[]", { status: 200 }))
      .mockResolvedValueOnce(new Response("[]", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    const { POST } = await import("./route");
    const res = await POST(
      new Request("https://app.test/api/setup/migrate", {
        method: "POST",
        body: JSON.stringify({
          supabaseUrl: "https://proj123.supabase.co",
          accessToken: "sbp_token",
          action: "status",
        }),
      }),
    );
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.remainingCount).toBe(2);
  });

  it("reports applied and remaining migrations on status", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response("[]", { status: 200 }))
      .mockResolvedValueOnce(
        new Response(JSON.stringify([{ version: "001" }]), { status: 200 }),
      );
    vi.stubGlobal("fetch", fetchMock);

    const { POST } = await import("./route");
    const res = await POST(
      new Request("https://app.test/api/setup/migrate", {
        method: "POST",
        body: JSON.stringify({
          supabaseUrl: "https://proj123.supabase.co",
          accessToken: "sbp_token",
          action: "status",
        }),
      }),
    );

    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json).toEqual({
      ok: true,
      projectRef: "proj123",
      total: 2,
      appliedCount: 1,
      remainingCount: 1,
      done: false,
      nextFilename: "002_second.sql",
    });
  });

  it("applies pending migrations inside a transaction and records them", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response("[]", { status: 200 }))
      .mockResolvedValueOnce(
        new Response(JSON.stringify([{ version: "001" }]), { status: 200 }),
      )
      .mockResolvedValueOnce(new Response("[]", { status: 200 }))
      .mockResolvedValueOnce(new Response("[]", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    const { POST } = await import("./route");
    const res = await POST(
      new Request("https://app.test/api/setup/migrate", {
        method: "POST",
        body: JSON.stringify({
          supabaseUrl: "https://proj123.supabase.co",
          accessToken: "sbp_token",
          action: "apply-next",
          batchSize: 5,
        }),
      }),
    );

    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json).toEqual({
      ok: true,
      projectRef: "proj123",
      appliedNow: ["002_second.sql"],
      authConfigured: false,
      total: 2,
      appliedCount: 2,
      remainingCount: 0,
      done: true,
      nextFilename: null,
    });
    expect(fetchMock).toHaveBeenCalledTimes(4);
    const [, init] = fetchMock.mock.calls[2];
    const sentBody = JSON.parse(init.body as string);
    expect(sentBody.query).toContain("CREATE TABLE IF NOT EXISTS t2");
    expect(sentBody.query).toContain(
      "INSERT INTO supabase_migrations.schema_migrations",
    );
    const [, notifyInit] = fetchMock.mock.calls[3];
    expect(JSON.parse(notifyInit.body as string).query).toContain(
      "NOTIFY pgrst",
    );
  });

  it("discovers Supabase projects, fetches API keys, and reports migration status from token alone", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify([{ id: "projabc", name: "My CRM", region: "eu-west-1" }]),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify([
            { name: "anon", api_key: "anon-secret-val" },
            { name: "service_role", api_key: "srv-secret-val" },
          ]),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(new Response("[]", { status: 200 }))
      .mockResolvedValueOnce(
        new Response(JSON.stringify([{ version: "001" }]), { status: 200 }),
      );
    vi.stubGlobal("fetch", fetchMock);

    const { POST } = await import("./route");
    const res = await POST(
      new Request("https://app.test/api/setup/migrate", {
        method: "POST",
        body: JSON.stringify({
          accessToken: "sbp_token",
          action: "discover",
        }),
      }),
    );

    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json).toEqual({
      ok: true,
      projects: [{ id: "projabc", name: "My CRM", region: "eu-west-1", status: "" }],
      authConfigured: false,
      selectedProject: {
        ref: "projabc",
        supabaseUrl: "https://projabc.supabase.co",
        anonKey: "anon-secret-val",
        serviceRoleKey: "srv-secret-val",
      },
      migrationStatus: {
        total: 2,
        appliedCount: 1,
        remainingCount: 1,
        done: false,
        nextFilename: "002_second.sql",
      },
    });
  });

  it("configures Supabase Auth site_url and uri_allow_list when siteUrl is provided", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify([{ id: "projabc", name: "My CRM", region: "eu-west-1" }]),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(new Response("[]", { status: 200 }))
      .mockResolvedValueOnce(new Response("[]", { status: 200 }))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            site_url: "http://localhost:3000",
            uri_allow_list: "",
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify([{ version: "001" }]), { status: 200 }),
      )
      .mockResolvedValueOnce(new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    const { POST } = await import("./route");
    const res = await POST(
      new Request("https://app.test/api/setup/migrate", {
        method: "POST",
        body: JSON.stringify({
          accessToken: "sbp_token",
          siteUrl: "https://watsapp.example.workers.dev",
          action: "discover",
        }),
      }),
    );

    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.authConfigured).toBe(true);
    const patchCall = fetchMock.mock.calls.find(
      ([url, init]) =>
        typeof url === "string" &&
        url.endsWith("/config/auth") &&
        init?.method === "PATCH",
    );
    expect(patchCall).toBeDefined();
    expect(JSON.parse(patchCall![1].body as string)).toEqual({
      site_url: "https://watsapp.example.workers.dev",
      uri_allow_list: "https://watsapp.example.workers.dev/**",
    });
  });
});

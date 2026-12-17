import { afterEach, describe, expect, it, vi } from "vitest";
import { isDatabaseMissing } from "./guard";

describe("isDatabaseMissing", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("returns true when Supabase returns PGRST205 missing table", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            code: "PGRST205",
            message:
              "Could not find the table 'public.profiles' in the schema cache",
          }),
          { status: 404, headers: { "Content-Type": "application/json" } },
        ),
      ),
    );

    await expect(
      isDatabaseMissing("https://demo.supabase.co", "anon-key"),
    ).resolves.toBe(true);
  });

  it("returns false when public.profiles exists or query succeeds", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValueOnce(new Response("[]", { status: 200 })),
    );

    await expect(
      isDatabaseMissing("https://demo.supabase.co", "anon-key"),
    ).resolves.toBe(false);
  });

  it("returns false on transient network failure so setup stays closed", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockRejectedValueOnce(new Error("timeout")),
    );

    await expect(
      isDatabaseMissing("https://demo.supabase.co", "anon-key"),
    ).resolves.toBe(false);
  });
});

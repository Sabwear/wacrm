import { describe, expect, it } from "vitest";
import {
  buildEnvEntries,
  extractSupabaseProjectRef,
  formatDotEnv,
  formatWranglerSecretsJson,
  parseSupabaseEnvInput,
  type SetupStatus,
} from "./env-bundle";

const emptyStatus: SetupStatus = {
  supabaseUrl: false,
  supabaseAnonKey: false,
  supabaseServiceRoleKey: false,
  encryptionKey: false,
  metaAppSecret: false,
  cronSecret: false,
  siteUrl: false,
};

describe("parseSupabaseEnvInput", () => {
  it("parses standard and publishable Supabase .env snippets", () => {
    const parsed = parseSupabaseEnvInput(`
      # Supabase Next.js snippet
      export NEXT_PUBLIC_SUPABASE_URL="https://demo123.supabase.co/"
      NEXT_PUBLIC_SUPABASE_PUBLISHABLE_DEFAULT_KEY='sb_publishable_abc'
      SUPABASE_SERVICE_ROLE_KEY=sb_secret_xyz
      META_APP_SECRET=meta123
    `);

    expect(parsed).toEqual({
      supabaseUrl: "https://demo123.supabase.co",
      supabaseAnonKey: "sb_publishable_abc",
      supabaseServiceRoleKey: "sb_secret_xyz",
      metaAppSecret: "meta123",
    });
  });

  it("extracts bare supabase.co URL lines", () => {
    expect(parseSupabaseEnvInput("https://myproj.supabase.co/")).toEqual({
      supabaseUrl: "https://myproj.supabase.co",
    });
  });
});

describe("extractSupabaseProjectRef", () => {
  it("extracts project ref from standard Supabase URLs", () => {
    expect(extractSupabaseProjectRef("https://abcdefghij.supabase.co")).toBe(
      "abcdefghij",
    );
    expect(extractSupabaseProjectRef("https://custom.example.com")).toBeNull();
    expect(extractSupabaseProjectRef("not a url")).toBeNull();
  });
});

describe("formatDotEnv and formatWranglerSecretsJson", () => {
  it("formats filled values and comments out missing required fields", () => {
    const entries = buildEnvEntries(
      {
        supabaseUrl: "https://demo.supabase.co",
        supabaseAnonKey: "anon-key",
        supabaseServiceRoleKey: "",
        encryptionKey: "a".repeat(64),
        cronSecret: "b".repeat(64),
        metaAppSecret: "",
        siteUrl: "https://watsapp.example.workers.dev",
      },
      { ...emptyStatus, cronSecret: true },
    );

    const fullEnv = formatDotEnv(entries);
    expect(fullEnv).toContain("NEXT_PUBLIC_SUPABASE_URL=https://demo.supabase.co");
    expect(fullEnv).toContain("NEXT_PUBLIC_SUPABASE_ANON_KEY=anon-key");
    expect(fullEnv).toContain(
      "# SUPABASE_SERVICE_ROLE_KEY=your-supabase-service-role-key",
    );
    expect(fullEnv).not.toContain("META_APP_SECRET");

    const missingOnlyEnv = formatDotEnv(entries, { onlyMissing: true });
    expect(missingOnlyEnv).not.toContain("AUTOMATION_CRON_SECRET");
    expect(missingOnlyEnv).toContain("ENCRYPTION_KEY=");

    const secretsJson = JSON.parse(
      formatWranglerSecretsJson(entries, { onlyMissing: true }),
    );
    expect(secretsJson).toEqual({
      NEXT_PUBLIC_SUPABASE_URL: "https://demo.supabase.co",
      NEXT_PUBLIC_SUPABASE_ANON_KEY: "anon-key",
      ENCRYPTION_KEY: "a".repeat(64),
      NEXT_PUBLIC_SITE_URL: "https://watsapp.example.workers.dev",
    });
  });
});

import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { BUNDLED_MIGRATIONS } from "./migrations.generated";

describe("BUNDLED_MIGRATIONS", () => {
  it("matches every .sql file in supabase/migrations in exact filename order", () => {
    const dir = path.join(process.cwd(), "supabase", "migrations");
    const files = readdirSync(dir)
      .filter((name) => name.endsWith(".sql"))
      .sort((a, b) => a.localeCompare(b));

    expect(BUNDLED_MIGRATIONS.map((m) => m.filename)).toEqual(files);
    for (const migration of BUNDLED_MIGRATIONS) {
      const diskSql = readFileSync(path.join(dir, migration.filename), "utf8");
      expect(migration.sql).toBe(diskSql);
    }
  });
});

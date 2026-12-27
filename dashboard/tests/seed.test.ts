import { afterEach, describe, expect, it } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

let dir = "";
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("seed script", () => {
  it("fills an empty database without errors", () => {
    dir = mkdtempSync(join(tmpdir(), "litesoup-seed-"));
    const path = join(dir, "db.sqlite");
    const run = Bun.spawnSync([process.execPath, "run", join(import.meta.dir, "../src/seed.ts")], {
      env: { ...process.env, DB_PATH: path, SEED_ADMIN_PASSWORD: "test-only" },
      stdout: "pipe",
      stderr: "pipe",
    });
    expect(run.stderr.toString()).toBe("");
    expect(run.exitCode).toBe(0);

    const db = new Database(path);
    const count = (table: string) =>
      db.query<{ n: number }, []>(`SELECT COUNT(*) AS n FROM ${table}`).get()?.n;
    expect(count("servers")).toBe(3);
    expect(count("sites")).toBe(6);
    expect(count("activity_log")).toBe(12);
    db.close();
  });
});

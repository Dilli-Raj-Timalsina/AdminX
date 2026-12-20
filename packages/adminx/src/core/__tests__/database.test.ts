import { types } from "pg";
import { describe, expect, it, vi } from "vitest";

import { silentLogger } from "@/logger";
import { createDatabase, queryTypes } from "../database";

describe("database type parsers", () => {
  it("reads a DATE as its YYYY-MM-DD text, not as a Date at the server's midnight", () => {
    expect(queryTypes.getTypeParser(types.builtins.DATE)("2024-02-29")).toBe("2024-02-29");
  });

  it("leaves other types to node-postgres, and its global parsers alone", () => {
    expect(queryTypes.getTypeParser(types.builtins.INT4)("42")).toBe(42);
    expect(types.getTypeParser(types.builtins.DATE)("2024-02-29")).toBeInstanceOf(Date);
  });
});

describe("createDatabase", () => {
  it("runs queries on a pool it's given, with AdminX's type parsers, and never closes it", async () => {
    const pool = { query: vi.fn().mockResolvedValue({ rows: [{ one: 1 }] }), end: vi.fn() };
    const db = createDatabase(pool, silentLogger);
    expect(await db.query("SELECT $1::int AS one", [1])).toEqual({ rows: [{ one: 1 }] });
    expect(pool.query).toHaveBeenCalledWith({ text: "SELECT $1::int AS one", values: [1], types: queryTypes });
    await db.close();
    expect(pool.end).not.toHaveBeenCalled();
  });

  it("describes where a connection string points, without the password", () => {
    const db = createDatabase("postgres://app:secret@db.example.com:6543/shop", silentLogger);
    expect(db.description).toBe("db.example.com:6543/shop");
    void db.close();
  });

  it("asks for DATABASE_URL when no database is configured", () => {
    vi.stubEnv("DATABASE_URL", "");
    vi.stubEnv("PGHOST", "");
    vi.stubEnv("PGDATABASE", "");
    expect(() => createDatabase(undefined, silentLogger)).toThrow(/Set DATABASE_URL/);
    vi.unstubAllEnvs();
  });
});

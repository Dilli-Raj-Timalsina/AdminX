import { types } from "pg";
import { describe, expect, it, vi } from "vitest";

import { silentLogger } from "@/logger";
import { createDatabase, queryTypes, reasonOf } from "../database";

describe("database type parsers", () => {
  it("reads a DATE as its YYYY-MM-DD text, not as a Date at the server's midnight", () => {
    expect(queryTypes.getTypeParser(types.builtins.DATE)("2024-02-29")).toBe("2024-02-29");
  });

  it("reads a TIMESTAMP as ISO 8601 text without an offset, not as a Date in the server's time zone", () => {
    const parse = queryTypes.getTypeParser(types.builtins.TIMESTAMP);
    expect(parse("2025-01-31 09:30:00")).toBe("2025-01-31T09:30:00");
    expect(parse("2025-01-31 09:30:00.123456")).toBe("2025-01-31T09:30:00.123456");
  });

  it.each([
    ["2025-01-31 09:30:00+00", "2025-01-31T09:30:00.000Z"],
    ["2025-01-31 09:30:00.1+00", "2025-01-31T09:30:00.100Z"],
    ["2025-01-31 09:30:00.123+00", "2025-01-31T09:30:00.123Z"],
    ["2025-01-31 09:30:00.123456+00", "2025-01-31T09:30:00.123456Z"],
    ["2025-01-31 09:30:00.1234+00", "2025-01-31T09:30:00.123400Z"],
    ["1969-12-31 23:59:59.999999+00", "1969-12-31T23:59:59.999999Z"],
    // Whatever the connection's time zone is, it's the same moment in UTC.
    ["2025-01-01 05:15:00.000001+05:45", "2024-12-31T23:30:00.000001Z"],
    ["2024-12-31 20:00:00-03:30", "2024-12-31T23:30:00.000Z"],
    ["1900-01-01 05:41:16+05:41:16", "1900-01-01T00:00:00.000Z"],
    ["0099-01-01 00:00:00+00", "0099-01-01T00:00:00.000Z"],
    ["0044-03-15 12:00:00+00 BC", "-000043-03-15T12:00:00.000Z"],
    ["infinity", "infinity"],
  ])("reads the TIMESTAMPTZ %s as %s, with every digit it has", (stored, returned) => {
    expect(queryTypes.getTypeParser(types.builtins.TIMESTAMPTZ)(stored)).toBe(returned);
  });

  it("reads BIGINT and NUMERIC as numbers, and as text when a number would change the value", () => {
    const read = (oid: number, value: string) => queryTypes.getTypeParser(oid)(value);
    expect(read(types.builtins.INT8, "-42")).toBe(-42);
    expect(read(types.builtins.INT8, "9007199254740993")).toBe("9007199254740993");
    expect(read(types.builtins.NUMERIC, "19.90")).toBe(19.9);
    expect(read(types.builtins.NUMERIC, "0.000001")).toBe(0.000001);
    expect(read(types.builtins.NUMERIC, "12345678901234.56")).toBe("12345678901234.56");
    expect(types.getTypeParser(types.builtins.INT8)("42")).toBe("42");
  });

  it("leaves other types to node-postgres, and its global parsers alone", () => {
    expect(queryTypes.getTypeParser(types.builtins.INT4)("42")).toBe(42);
    expect(types.getTypeParser(types.builtins.TIMESTAMPTZ)("2025-01-31 09:30:00+00")).toBeInstanceOf(Date);
    expect(types.getTypeParser(types.builtins.DATE)("2024-02-29")).toBeInstanceOf(Date);
    expect(types.getTypeParser(types.builtins.TIMESTAMP)("2025-01-31 09:30:00")).toBeInstanceOf(Date);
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

  it("describes a pool it's given, and the variables node-postgres reads, by where they point", () => {
    const pool = {
      query: vi.fn(),
      connect: vi.fn(),
      totalCount: 0,
      options: { host: "db", port: 6543, database: "shop" },
    };
    expect(createDatabase(pool, silentLogger).description).toBe("db:6543/shop");

    vi.stubEnv("DATABASE_URL", "");
    vi.stubEnv("PGHOST", "db.example.com");
    vi.stubEnv("PGPORT", "6543");
    vi.stubEnv("PGDATABASE", "shop");
    expect(createDatabase(undefined, silentLogger).description).toBe("db.example.com:6543/shop");
    vi.unstubAllEnvs();
  });

  it("asks for DATABASE_URL when no database is configured", () => {
    vi.stubEnv("DATABASE_URL", "");
    vi.stubEnv("PGHOST", "");
    vi.stubEnv("PGDATABASE", "");
    expect(() => createDatabase(undefined, silentLogger)).toThrow(/Set DATABASE_URL/);
    vi.unstubAllEnvs();
  });
});

describe("transaction", () => {
  const poolOf = (query: (sql: string) => unknown) => {
    const log: string[] = [];
    const client = {
      query: async ({ text }: { text: string }) => {
        log.push(text);
        return { rows: ((await query(text)) ?? []) as any[] };
      },
      on: vi.fn(),
      off: vi.fn(),
      release: vi.fn(),
    };
    const pool = { query: vi.fn(), connect: vi.fn(async () => client), totalCount: 0 };
    return { db: createDatabase(pool, silentLogger), pool, client, log };
  };

  it("runs on one connection, which goes back to the pool", async () => {
    const { db, pool, client, log } = poolOf((sql) => (sql === "SELECT 1" ? [{ one: 1 }] : []));
    const rows = await db.transaction?.(async (query) => (await query("SELECT 1")).rows);
    expect(rows).toEqual([{ one: 1 }]);
    expect(log).toEqual(["BEGIN", "SELECT 1", "COMMIT"]);
    expect(pool.connect).toHaveBeenCalledTimes(1);
    expect(pool.query).not.toHaveBeenCalled();
    expect(client.release).toHaveBeenCalledExactlyOnceWith(false);
    expect(client.off.mock.calls).toEqual(client.on.mock.calls);
  });

  it("is rolled back when the work fails, and when it can't be committed", async () => {
    const failing = poolOf(() => undefined);
    const work = failing.db.transaction?.(async (query) => {
      await query("DELETE FROM t");
      throw new Error("changed my mind");
    });
    await expect(work).rejects.toThrow("changed my mind");
    expect(failing.log).toEqual(["BEGIN", "DELETE FROM t", "ROLLBACK"]);
    expect(failing.client.release).toHaveBeenCalledExactlyOnceWith(false);

    const unkept = poolOf((sql) => {
      if (sql === "COMMIT") throw new Error("deferred constraint");
    });
    await expect(unkept.db.transaction?.(async () => {})).rejects.toThrow("deferred constraint");
    expect(unkept.log.at(-1)).toBe("ROLLBACK");
  });

  it("doesn't put a broken connection back in the pool", async () => {
    const { db, client } = poolOf((sql) => {
      if (sql !== "BEGIN") throw new Error("Connection terminated unexpectedly");
    });
    await expect(db.transaction?.((query) => query("SELECT 1"))).rejects.toThrow("terminated");
    expect(client.release).toHaveBeenCalledExactlyOnceWith(true);
  });

  it("needs a pool: a wrapper could send each query to another connection", () => {
    expect(createDatabase({ query: vi.fn() }, silentLogger).transaction).toBeUndefined();
    expect(createDatabase({ query: vi.fn(), connect: vi.fn() } as any, silentLogger).transaction).toBeUndefined();
    const own = createDatabase("postgres://localhost/shop", silentLogger);
    expect(own.transaction).toBeDefined();
    void own.close();
  });
});

describe("reasonOf", () => {
  it("finds the words in the error of a host with several addresses, which has none itself", () => {
    expect(reasonOf(new Error("password authentication failed"))).toBe("password authentication failed");
    const refused = ["::1:5432", "127.0.0.1:5432"].map((address) => new Error(`connect ECONNREFUSED ${address}`));
    expect(reasonOf(new AggregateError(refused))).toBe(
      "connect ECONNREFUSED ::1:5432, connect ECONNREFUSED 127.0.0.1:5432",
    );
  });
});

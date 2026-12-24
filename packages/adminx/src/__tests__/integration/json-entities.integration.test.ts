import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { startIntegrationApp } from "./harness";

// As an AI agent would write it, next to nothing else: no TypeScript, and no change to a config.
const reservations = `{
  "$schema": "../node_modules/adminxjs/entity.schema.json",
  "key": "tableReservations",
  "dbConfig": { "timestamps": true, "indexes": [{ "fields": ["guest", "startsOn"], "unique": true }] },
  "fields": [
    { "key": "guest", "dbConfig": { "type": "varchar" }, "saveOptions": { "trim": true, "format": "email" } },
    { "key": "seats", "dbConfig": { "type": "smallint" }, "saveOptions": { "min": 1, "max": 8 } },
    { "key": "startsOn", "dbConfig": { "type": "date" } },
    {
      "key": "area",
      "dbConfig": { "type": "varchar", "nullable": true },
      "inputOptions": { "selectOptions": [{ "label": "Garden", "value": "garden" }, { "label": "Bar", "value": "bar" }] }
    }
  ]
}`;

let dir: string;
let app: Awaited<ReturnType<typeof startIntegrationApp>>;

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "adminx-json-"));
  writeFileSync(join(dir, "reservations.json"), reservations);
  app = await startIntegrationApp({ entities: [dir] });
});

afterAll(async () => {
  await app?.close();
  rmSync(dir, { recursive: true, force: true });
});

describe("an entity from a JSON file", () => {
  const reservation = { guest: " ada@example.com ", seats: 2, starts_on: "2027-01-31" };

  it("gets a table with its defaults, timestamps and indexes", async () => {
    const { rows } = await app.pool.query(
      "SELECT column_name FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'table_reservations' ORDER BY ordinal_position",
    );
    expect(rows.map((row) => row.column_name)).toEqual([
      "id",
      "guest",
      "seats",
      "starts_on",
      "area",
      "created_at",
      "updated_at",
    ]);
    const indexes = await app.pool.query("SELECT indexname FROM pg_indexes WHERE schemaname = current_schema()");
    expect(indexes.rows.map((row) => row.indexname)).toContain("uq_table_reservations_guest_starts_on");
  });

  it("saves records that follow its rules, and says what's wrong with the others", async () => {
    const created = await app.post("/api/table_reservations", reservation);
    expect(created.status).toBe(201);
    expect(created.body.responseObject).toMatchObject({ guest: "ada@example.com", seats: 2, area: null });

    const refused = await app.post("/api/table_reservations", { ...reservation, guest: "ada", seats: 0, area: "roof" });
    expect(refused.status).toBe(400);
    expect(refused.body.message).toContain("guest: Guest must be an email address, such as ada@example.com");
    expect(refused.body.message).toContain("seats: Seats must be at least 1");
    expect(refused.body.message).toContain("area: Invalid enum value. Expected 'garden' | 'bar'");
    expect((await app.post("/api/table_reservations", reservation)).status).toBe(409);
  });

  it("keeps older rows that a new rule would refuse readable, and checks what changes", async () => {
    const { rows } = await app.pool.query(
      "INSERT INTO table_reservations (guest, seats, starts_on) VALUES ('walk-in', 20, '2027-02-01') RETURNING id",
    );
    const path = `/api/table_reservations/${rows[0].id}`;
    expect((await app.get(path)).body.responseObject).toMatchObject({ guest: "walk-in", seats: 20 });
    expect((await app.patch(path, { seats: 9 })).status).toBe(400);
    expect((await app.patch(path, { seats: 8 })).body.responseObject).toMatchObject({ guest: "walk-in", seats: 8 });
  });
});

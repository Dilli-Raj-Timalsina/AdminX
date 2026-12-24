import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { defineEntity } from "@/entities";
import { startIntegrationApp } from "./harness";

// The tables have the names that the service's SQL uses as aliases, which must not confuse it.

/** Refers to itself, and its name takes two fields. */
const Authors = defineEntity({
  key: "authors",
  dbConfig: { tableName: "r0" },
  fields: [
    { key: "firstName", dbConfig: { type: "varchar" } },
    { key: "lastName", dbConfig: { type: "varchar", nullable: true } },
    { key: "mentorId", dbConfig: { type: "uuid", nullable: true, references: "authors", onDelete: "set-null" } },
  ],
});

/** Has ids that people write, in a column with another name. */
const Topics = defineEntity({
  key: "topics",
  dbConfig: { tableName: "r" },
  fields: [
    { key: "id", dbConfig: { columnName: "code", type: "varchar" } },
    { key: "title", dbConfig: { type: "varchar" } },
  ],
});

const Posts = defineEntity({
  key: "posts",
  dbConfig: { tableName: "row" },
  fields: [
    { key: "title", dbConfig: { type: "varchar" } },
    { key: "views", dbConfig: { type: "integer" } },
    { key: "authorId", dbConfig: { type: "uuid", references: "authors" } },
    { key: "editorId", dbConfig: { type: "uuid", nullable: true, references: "authors", onDelete: "set-null" } },
    { key: "topic", dbConfig: { type: "varchar", nullable: true, references: "topics" } },
  ],
});

/** Has no text of its own, and goes with its post. */
const Likes = defineEntity({
  key: "likes",
  fields: [
    { key: "id", dbConfig: { type: "integer" } },
    { key: "postId", dbConfig: { type: "uuid", references: "posts", onDelete: "cascade" } },
    { key: "authorId", dbConfig: { type: "uuid", references: "authors" } },
  ],
});

/** One at most for each like, and nothing names one. */
const Receipts = defineEntity({
  key: "receipts",
  fields: [
    { key: "likeId", dbConfig: { type: "integer", nullable: true, unique: true, references: "likes" } },
    { key: "sentOn", dbConfig: { type: "date", nullable: true } },
  ],
});

const entities = [Receipts, Likes, Posts, Topics, Authors];

let app: Awaited<ReturnType<typeof startIntegrationApp>>;

/** Creates a record and returns it. */
const create = async (table: string, body: object) => {
  const response = await app.post(`/api/${table}`, body);
  expect(response).toMatchObject({ status: 201 });
  return response.body.responseObject;
};
const read = async (path: string) => {
  const response = await app.get(`/api/${path}`);
  expect(response).toMatchObject({ status: 200 });
  return response.body.responseObject;
};
const query = (parameters: Record<string, string>) => new URLSearchParams(parameters).toString();
const NOBODY = "3f2504e0-4f89-41d3-9a0c-0305e82c3302";

// Characters that mean something in SQL, in Postgres arrays or in patterns.
const ODD_CODE = `it's "50%", {a}\\_`;

let ada: any;
let grace: any;
let alan: any;
let topic: any;
let notes: any;

beforeAll(async () => {
  app = await startIntegrationApp({ entities });
  ada = await create("r0", { first_name: "Ada", last_name: "Lovelace" });
  grace = await create("r0", { first_name: "Grace", last_name: "Hopper", mentor_id: ada.id });
  alan = await create("r0", { first_name: "Alan" });
  topic = await create("r", { code: ODD_CODE, title: "Engines" });
  await create("r", { code: "a", title: "Compilers" });
  notes = await create("row", { title: "Notes", views: 3, author_id: ada.id, topic: ODD_CODE });
  await create("row", { title: "Compilers", views: 5, author_id: grace.id, editor_id: ada.id, topic: "a" });
  await create("row", { title: "Machines", views: 1, author_id: alan.id, editor_id: grace.id });
  await create("row", { title: "Sketch", views: 7, author_id: ada.id, editor_id: alan.id, topic: ODD_CODE });
});

afterAll(async () => {
  await app?.close();
});

describe("include", () => {
  it("puts the records into the rows of a list, as they are on their own", async () => {
    const { rows } = await read(`row?${query({ include: "author,editor,topic_record", sort: "views" })}`);
    expect(rows).toMatchObject([
      { title: "Machines", author: alan, editor: grace, topic_record: null },
      { title: "Notes", author: ada, editor: null, topic_record: topic },
      { title: "Compilers", author: grace, editor: ada, topic_record: { code: "a", title: "Compilers" } },
      { title: "Sketch", author: ada, editor: alan, topic_record: topic },
    ]);
    // The ids stay, and records aren't followed any further.
    expect(rows[2]).toMatchObject({ author_id: grace.id, editor_id: ada.id, topic: "a" });
    expect(rows[2].author).toEqual(grace);
    expect(rows[2].author).not.toHaveProperty("mentor");
  });

  it("reads records of the entity itself", async () => {
    expect(await read(`r0/${grace.id}?include=mentor`)).toEqual({ ...grace, mentor: ada });
    expect(await read(`r0/${ada.id}?include=mentor`)).toEqual({ ...ada, mentor: null });
    expect(await read(`r0/${ada.id}`)).toEqual(ada);
  });

  it("puts them into the groups of an aggregate", async () => {
    const { groups } = await read(
      `row/aggregate?${query({ groupBy: "topic", include: "topic_record", sum: "views", sort: "-sum.views" })}`,
    );
    expect(groups).toEqual([
      { group: { topic: ODD_CODE, topic_record: topic }, count: 2, sum: { views: 10 } },
      { group: { topic: "a", topic_record: { code: "a", title: "Compilers" } }, count: 1, sum: { views: 5 } },
      { group: { topic: null, topic_record: null }, count: 1, sum: { views: 1 } },
    ]);
  });

  it("works with integer ids, and one-to-one", async () => {
    const like = await create("likes", { post_id: notes.id, author_id: alan.id });
    const receipt = await create("receipts", { like_id: like.id });
    expect(await read(`receipts/${receipt.id}?include=like`)).toEqual({ ...receipt, like });
    const again = await app.post("/api/receipts", { like_id: like.id });
    expect(again.status).toBe(409);
    expect(again.body.responseObject.errors).toMatchObject([{ in: "body", path: ["like_id"] }]);
    // Any number of receipts can be for no like.
    const free = await create("receipts", {});
    await create("receipts", {});
    expect(await read(`receipts/${free.id}?include=like`)).toEqual({ ...free, like: null });
    for (const { id } of (await read("receipts")).rows) await app.delete(`/api/receipts/${id}`);
    expect((await app.delete(`/api/likes/${like.id}`)).status).toBe(200);
  });
});

describe("sort by a record's name", () => {
  const titles = async (sort: string, more: Record<string, string> = {}) =>
    (await read(`row?${query({ sort, ...more })}`)).rows.map(({ title }: any) => title);

  it("goes by all the fields that name it, with the rows that refer to none last", async () => {
    expect(await titles("author,title")).toEqual(["Notes", "Sketch", "Machines", "Compilers"]);
    expect(await titles("-author,title")).toEqual(["Compilers", "Machines", "Notes", "Sketch"]);
    expect(await titles("editor,title")).toEqual(["Compilers", "Sketch", "Machines", "Notes"]);
    expect(await titles("topic_record,author,-title")).toEqual(["Compilers", "Sketch", "Notes", "Machines"]);
    // The column itself still sorts by the id, and both can be used at once.
    expect(await titles("topic,views")).toEqual(await titles("topic,views,author"));
  });

  it("combines with filters, a search and other included records", async () => {
    const parameters = { "views[gte]": "2", search: "ada", include: "author,editor" };
    const { rows, total } = await read(`row?${query({ sort: "-author", ...parameters })}`);
    expect(rows.map(({ title }: any) => title)).toEqual(["Compilers", expect.any(String), expect.any(String)]);
    expect(total).toBe(3);
    expect(rows[0]).toMatchObject({ author: grace, editor: ada });
  });

  it("neither repeats nor skips rows from page to page, also where names are the same", async () => {
    const twins = [];
    for (let index = 0; index < 4; index++) twins.push(await create("r0", { first_name: "Sam", last_name: "Lee" }));
    for (const [index, twin] of [...twins, ...twins].entries()) {
      await create("row", { title: `Twin ${index}`, views: 100, author_id: twin.id, editor_id: null });
    }
    for (const sort of ["author", "-author", "editor", "-topic_record,author", "author,editor,topic_record"]) {
      const all = (await read(`row?${query({ sort, pageSize: "100" })}`)).rows.map(({ id }: any) => id);
      expect(new Set(all).size).toBe(12);
      const paged: string[] = [];
      for (let page = 1; page <= 5; page++) {
        const { rows } = await read(`row?${query({ sort, pageSize: "3", page: String(page) })}`);
        paged.push(...rows.map(({ id }: any) => id));
      }
      expect(paged).toEqual(all);
    }
    for (const { id } of (await read(`row?${query({ views: "100" })}`)).rows) await app.delete(`/api/row/${id}`);
    for (const { id } of twins) expect((await app.delete(`/api/r0/${id}`)).status).toBe(200);
  });
});

describe("search", () => {
  const found = async (table: string, search: string) => {
    const { rows, total } = await read(`${table}?${query({ search, sort: table === "row" ? "views" : "" })}`);
    expect(total).toBe(rows.length);
    return rows.map((row: any) => row.title ?? row.first_name ?? row.id);
  };

  it("finds rows by the names of the records they refer to, also when a name takes two fields", async () => {
    expect(await found("row", "lovelace")).toEqual(["Notes", "Compilers", "Sketch"]); // The author's or the editor's.
    expect(await found("row", "ada love")).toEqual(["Notes", "Compilers", "Sketch"]);
    expect(await found("row", "engine")).toEqual(["Notes", "Sketch"]);
    expect(await found("row", "machines")).toEqual(["Machines"]);
    expect((await found("r0", "ada lovelace")).sort()).toEqual(["Ada", "Grace"]); // Grace by her mentor's.
    expect(await found("row", "nobody")).toEqual([]);
  });

  it("takes %, _ and \\ for what they are", async () => {
    // They're in the code of these two posts' topic, and not in the others.
    for (const search of ["%", "_", "\\", "'", '"50%"', "{a}\\_"]) {
      expect(await found("row", search)).toEqual(["Notes", "Sketch"]);
    }
    expect(await found("row", "' OR 1=1 --")).toEqual([]);
    expect(await found("row", "50_")).toEqual([]);
  });

  it("works in an entity that has no text itself, and counts with aggregates", async () => {
    const like = await create("likes", { post_id: notes.id, author_id: alan.id });
    expect(await found("likes", "alan")).toEqual([like.id]);
    expect(await found("likes", "note")).toEqual([like.id]);
    expect(await found("likes", "ada")).toEqual([]); // The author of its post: that's one step too far.
    const { groups } = await read(`likes/aggregate?${query({ search: "notes" })}`);
    expect(groups).toEqual([{ group: {}, count: 1 }]);
    // Nothing names a like, so receipts can't be searched.
    expect((await app.get("/api/receipts?search=1")).status).toBe(400);
    await app.delete(`/api/likes/${like.id}`);
  });
});

describe("references that don't hold", () => {
  const conflict = (message: string, column?: string) => ({
    status: 409,
    body: {
      success: false,
      message: column ? `${column}: ${message}` : message,
      responseObject: column ? { errors: [{ in: "body", path: [column], message }] } : null,
    },
  });

  it("are refused when a record is created or updated, by the name of the column", async () => {
    const post = { title: "Lost", views: 1, author_id: ada.id };
    expect(await app.post("/api/row", { ...post, author_id: NOBODY })).toMatchObject(
      conflict(`No author has the id "${NOBODY}"`, "author_id"),
    );
    expect(await app.post("/api/row", { ...post, topic: `${ODD_CODE}!)=(` })).toMatchObject(
      conflict(`No topic has the id ${JSON.stringify(`${ODD_CODE}!)=(`)}`, "topic"),
    );
    expect(await app.patch(`/api/row/${notes.id}`, { editor_id: NOBODY })).toMatchObject(
      conflict(`No author has the id "${NOBODY}"`, "editor_id"),
    );
    expect(await app.post("/api/receipts", { like_id: 999 })).toMatchObject(
      conflict("No like has the id 999", "like_id"),
    );
    expect((await read("row")).total).toBe(4);
  });

  it("aren't left behind by a deletion: it's refused, or the records are deleted or emptied", async () => {
    const [author, editor] = [await create("r0", { first_name: "Mary" }), await create("r0", { first_name: "Joan" })];
    const post = await create("row", { title: "Kept", views: 1, author_id: author.id, editor_id: editor.id });
    const like = await create("likes", { post_id: post.id, author_id: ada.id });
    const receipt = await create("receipts", { like_id: like.id });

    const refused = (what: string) => conflict(`Can't delete this ${what} Change or delete those first.`);
    expect(await app.delete(`/api/r0/${author.id}`)).toMatchObject(refused("author: posts still refer to it."));
    expect(await app.delete(`/api/row/${post.id}`)).toMatchObject(
      refused("post: receipts still refer to likes that would go with it."),
    );
    expect((await read(`row/${post.id}`)).id).toBe(post.id);
    expect((await read("likes")).total).toBe(1);

    expect((await app.delete(`/api/r0/${editor.id}`)).status).toBe(200);
    expect(await read(`row/${post.id}?include=author,editor`)).toMatchObject({ editor_id: null, editor: null, author });
    expect((await app.delete(`/api/receipts/${receipt.id}`)).status).toBe(200);
    expect((await app.delete(`/api/row/${post.id}`)).status).toBe(200);
    expect((await read("likes")).total).toBe(0);
    expect((await app.delete(`/api/r0/${author.id}`)).status).toBe(200);
    expect((await app.delete(`/api/r0/${author.id}`)).status).toBe(404);
  });

  it("may be kept by foreign keys and tables that AdminX doesn't have", async () => {
    const author = await create("r0", { first_name: "Mary" });
    await app.pool.query(
      "CREATE TABLE sessions (author UUID REFERENCES r0 (id) ON DELETE RESTRICT); ALTER TABLE likes ADD COLUMN by UUID",
    );
    await app.pool.query("INSERT INTO sessions VALUES ($1)", [author.id]);
    const expected = (records: string) =>
      conflict(`Can't delete this author: ${records} still refer to it. Change or delete those first.`);
    expect(await app.delete(`/api/r0/${author.id}`)).toMatchObject(expected("rows of the table sessions"));
    await app.pool.query("DROP TABLE sessions");

    // Someone's own key on an entity's table, on a column that the entity doesn't have.
    await app.pool.query("ALTER TABLE likes ADD FOREIGN KEY (by) REFERENCES r0 (id) ON DELETE RESTRICT");
    const like = await create("likes", { post_id: notes.id, author_id: ada.id });
    await app.pool.query("UPDATE likes SET by = $1", [author.id]);
    expect(await app.delete(`/api/r0/${author.id}`)).toMatchObject(expected("likes"));
    await app.delete(`/api/likes/${like.id}`);
    await app.pool.query("ALTER TABLE likes DROP COLUMN by");
    expect((await app.delete(`/api/r0/${author.id}`)).status).toBe(200);
  });
});

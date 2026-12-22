import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createEntity, editEntity } from "@/lib/api";
import { loadConfig } from "@/lib/config";

const respond = (status: number, body?: unknown, statusText = "") =>
  new Response(body === undefined ? "not json" : JSON.stringify(body), { status, statusText });

const fetchMock = vi.fn();

beforeEach(async () => {
  vi.stubGlobal("fetch", fetchMock);
  fetchMock.mockResolvedValueOnce(respond(200, { paths: { api: "/api" }, entities: [] }));
  await loadConfig();
  fetchMock.mockReset();
});

afterEach(() => {
  vi.unstubAllGlobals();
  fetchMock.mockReset();
});

describe("API errors", () => {
  it("returns the data of a successful call", async () => {
    fetchMock.mockResolvedValueOnce(respond(201, { success: true }));
    expect(await createEntity("books", { title: "x" })).toEqual({ data: { success: true }, status: 201 });
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/books",
      expect.objectContaining({ method: "POST", body: '{"title":"x"}' }),
    );
  });

  it("maps body errors to fields, keeping the first message for each", async () => {
    fetchMock.mockResolvedValueOnce(
      respond(400, {
        message: "Invalid input",
        responseObject: {
          errors: [
            { in: "body", path: ["title"], message: "Title is required" },
            { in: "body", path: ["title"], message: "Second message" },
            { in: "body", path: ["page_count"], message: "Expected number" },
          ],
        },
      }),
    );
    expect(await createEntity("books", {})).toEqual({
      error: "Invalid input",
      status: 400,
      fieldErrors: { title: "Title is required", page_count: "Expected number" },
    });
  });

  it("ignores errors that aren't about a body property", async () => {
    fetchMock.mockResolvedValueOnce(
      respond(400, {
        message: "Bad request",
        responseObject: {
          errors: [
            { in: "query", path: ["page"], message: "Bad page" },
            { in: "body", path: [], message: "No path" },
            { in: "body", path: [0], message: "Numeric path" },
            { in: "body", path: ["title"] },
          ],
        },
      }),
    );
    expect((await createEntity("books", {})).fieldErrors).toBeUndefined();
  });

  it("reports a conflict's message without field errors", async () => {
    fetchMock.mockResolvedValueOnce(respond(409, { message: "isbn already exists" }));
    expect(await editEntity("1", "books", { isbn: "x" })).toEqual({
      error: "isbn already exists",
      status: 409,
      fieldErrors: undefined,
    });
  });

  it("describes a failure that has no JSON body by its status", async () => {
    fetchMock.mockResolvedValueOnce(respond(502, undefined, "Bad Gateway"));
    expect(await createEntity("books", {})).toMatchObject({ error: "The API answered 502 Bad Gateway", status: 502 });
  });

  it("reports a network failure with status 0", async () => {
    fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    expect(await createEntity("books", {})).toEqual({ error: "Failed to fetch", status: 0 });
    fetchMock.mockRejectedValueOnce("boom");
    expect(await createEntity("books", {})).toEqual({ error: "Could not reach the API", status: 0 });
  });
});

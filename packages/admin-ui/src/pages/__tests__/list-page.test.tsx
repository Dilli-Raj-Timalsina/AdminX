import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { defineEntity } from "adminxjs/entities";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Route, Router } from "wouter";
import { memoryLocation } from "wouter/memory-location";

import { type AdminConfig, ConfigContext } from "@/lib/config";
import ListPage from "@/pages/list-page";

const api = vi.hoisted(() => ({ getAllEntities: vi.fn(), deleteEntity: vi.fn() }));
vi.mock("@/lib/api", () => api);

const gadgets = defineEntity({
  key: "gadgets",
  display: { description: "Things we sell" },
  fields: [{ key: "name", dbConfig: { type: "varchar" }, inputOptions: { label: "Name" } }],
});

const makers = defineEntity({ key: "makers", fields: [{ key: "name", dbConfig: { type: "varchar" } }] });
const counters = defineEntity({ key: "counters", fields: [{ key: "hits", dbConfig: { type: "integer" } }] });
/** Refers to a maker and to a counter, which has no name, and its id is in a column with another name. */
const parts = defineEntity({
  key: "parts",
  fields: [
    { key: "id", dbConfig: { type: "varchar", columnName: "code" } },
    { key: "size", dbConfig: { type: "integer" } },
    { key: "makerId", dbConfig: { type: "uuid", references: "makers", nullable: true } },
    { key: "counterId", dbConfig: { type: "uuid", references: "counters", nullable: true } },
  ],
});
const uses = defineEntity({
  key: "uses",
  fields: [{ key: "part", dbConfig: { type: "varchar", references: "parts", onDelete: "cascade" } }],
});

const config: AdminConfig = {
  title: "AdminX",
  version: "0.0.0-test",
  paths: { api: "/api", admin: "/admin", docs: null, mcp: null, health: null, llmsTxt: null },
  entities: [gadgets, makers, counters, parts, uses],
};

/** A page of rows, as the list endpoint answers. */
const page = (rows: Array<Record<string, unknown>>, total = rows.length) => ({
  data: { success: true, responseObject: { rows, total, page: 1, pageSize: 25 } },
  status: 200,
});

const renderList = (table = "gadgets") =>
  render(
    <ConfigContext.Provider value={config}>
      <Router hook={memoryLocation({ path: `/${table}/list` }).hook}>
        <Route path="/:table/list" component={ListPage} />
      </Router>
    </ConfigContext.Provider>,
  );

beforeEach(() => {
  api.getAllEntities.mockReset();
});

describe("the list page", () => {
  it("shows the entity's name, description and a create button while the first page loads", async () => {
    let answer: (value: unknown) => void = () => {};
    api.getAllEntities.mockReturnValueOnce(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    renderList();

    expect(screen.getByRole("heading", { name: "Gadgets" })).toBeInTheDocument();
    expect(screen.getByText("Things we sell")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "New gadget" })).toHaveAttribute("href", "/gadgets/create");
    expect(screen.getByRole("status")).toHaveTextContent("Loading gadgets…");
    expect(screen.queryByRole("table")).not.toBeInTheDocument();

    answer(page([{ id: "1", name: "Sprocket" }]));
    expect(await screen.findByRole("cell", { name: "Sprocket" })).toBeInTheDocument();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("links each row to its record's page", async () => {
    api.getAllEntities.mockResolvedValue(page([{ id: "1", name: "Sprocket" }]));
    renderList();
    expect(await screen.findByRole("link", { name: "View" })).toHaveAttribute("href", "/gadgets/1");
  });

  it("invites a first record when there are none", async () => {
    api.getAllEntities.mockResolvedValue(page([]));
    renderList();

    expect(await screen.findByText("No gadgets yet")).toBeInTheDocument();
    // One in the header and one in the empty state.
    const links = screen.getAllByRole("link", { name: "New gadget" });
    expect(links).toHaveLength(2);
    for (const link of links) expect(link).toHaveAttribute("href", "/gadgets/create");
    expect(screen.queryByRole("button", { name: "Clear search" })).not.toBeInTheDocument();
  });

  it("says nothing matches a search, and clears it", async () => {
    api.getAllEntities.mockImplementation(async (_table, params) =>
      params.search ? page([]) : page([{ id: "1", name: "Sprocket" }]),
    );
    const user = userEvent.setup();
    renderList();
    await screen.findByRole("cell", { name: "Sprocket" });

    await user.type(screen.getByRole("searchbox"), "zzz");
    expect(await screen.findByText("No gadgets match “zzz”")).toBeInTheDocument();
    expect(screen.queryByText("No gadgets yet")).not.toBeInTheDocument();
    expect(screen.queryByRole("cell", { name: "Sprocket" })).not.toBeInTheDocument();
    expect(api.getAllEntities).toHaveBeenLastCalledWith("gadgets", expect.objectContaining({ search: "zzz", page: 1 }));

    await user.click(screen.getByRole("button", { name: "Clear search" }));
    expect(await screen.findByRole("cell", { name: "Sprocket" })).toBeInTheDocument();
    expect(screen.getByRole("searchbox")).toHaveValue("");
    await waitFor(() => expect(api.getAllEntities).toHaveBeenLastCalledWith("gadgets", { page: 1, pageSize: 25 }));
  });

  describe("of an entity that refers to others", () => {
    const rows = [
      { code: "P-1", size: 3, maker_id: "m1", maker: { id: "m1", name: "Acme" }, counter_id: null, counter: null },
      { code: "P-2", size: 4, maker_id: "gone", maker: null, counter_id: "c1", counter: { id: "c1", hits: 5 } },
    ];
    const lastParams = () => api.getAllEntities.mock.lastCall?.[1];

    it("shows their names, and sorts by them where they have one", async () => {
      api.getAllEntities.mockResolvedValue(page(rows));
      renderList("parts");
      const maker = await screen.findByRole("link", { name: "Acme" });
      expect(maker).toHaveAttribute("href", "/makers/m1");
      expect(screen.queryByRole("cell", { name: "m1" })).not.toBeInTheDocument();
      // An id that no record has, and a record without a name, which its values stand for.
      expect(screen.getByRole("cell", { name: "gone" })).toBeInTheDocument();
      expect(screen.queryByRole("link", { name: "gone" })).not.toBeInTheDocument();
      expect(screen.getByRole("link", { name: "5" })).toHaveAttribute("href", "/counters/c1");
      // The parts' own links, by the ids in their code column.
      const views = screen.getAllByRole("link", { name: "View" });
      expect(views.map((link) => link.getAttribute("href"))).toEqual(["/parts/P-1", "/parts/P-2"]);
      expect(lastParams()).toEqual({ page: 1, pageSize: 25, include: "maker,counter" });

      await userEvent.click(screen.getByRole("button", { name: "Maker" }));
      await waitFor(() => expect(lastParams()).toMatchObject({ sort: "maker" }));
      expect(screen.getByRole("columnheader", { name: "Maker" })).toHaveAttribute("aria-sort", "ascending");
      await userEvent.click(screen.getByRole("button", { name: "Counter" }));
      await waitFor(() => expect(lastParams()).toMatchObject({ sort: "counter_id" }));
      // It has no text itself, and is found by its maker.
      expect(screen.getByRole("searchbox")).toHaveAttribute("title", "Finds text in ID, Maker");
    });

    it("says what deleting one does to the records that refer to it, and deletes it by its id", async () => {
      api.getAllEntities.mockResolvedValue(page(rows));
      api.deleteEntity.mockResolvedValue({ status: 200, data: {} });
      renderList("parts");
      await userEvent.click((await screen.findAllByRole("button", { name: "Delete" }))[1]);
      const dialog = screen.getByRole("alertdialog", { name: "Delete this part?" });
      expect(dialog).toHaveTextContent("This can't be undone. The uses that belong to it are deleted too.");
      await userEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
      await waitFor(() => expect(api.deleteEntity).toHaveBeenCalledWith("P-2", "parts"));
    });
  });
});

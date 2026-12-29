import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { defineEntity } from "adminxjs/entities";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Route, Router } from "wouter";
import { memoryLocation } from "wouter/memory-location";

import { type AdminConfig, ConfigContext } from "@/lib/config";
import ListPage from "@/pages/list-page";

const api = vi.hoisted(() => ({ getAllEntities: vi.fn(), deleteEntity: vi.fn(), importEntities: vi.fn() }));
vi.mock("@/lib/api", async (importActual) => ({ ...(await importActual<object>()), ...api }));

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
  window.history.replaceState(null, "", "/");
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

  it("exports what it shows: every page, with the filters, the search and the order", async () => {
    api.getAllEntities.mockResolvedValue(page([{ id: "1", name: "Sprocket" }]));
    window.history.replaceState(null, "", "/?name[contains]=ro,ck");
    const user = userEvent.setup();
    renderList();
    await screen.findByRole("cell", { name: "Sprocket" });
    const link = screen.getByRole("link", { name: "Export CSV" });
    expect(link).toHaveAttribute("download", "gadgets.csv");
    const asked = () => {
      const url = new URL(link.getAttribute("href") ?? "", "http://localhost");
      return [url.pathname, Object.fromEntries(url.searchParams)];
    };
    expect(asked()).toEqual(["/api/gadgets/export", { "name[contains]": "ro,ck" }]);

    await user.type(screen.getByRole("searchbox"), "cog & co");
    await user.click(within(screen.getByRole("columnheader", { name: /Name/ })).getByRole("button"));
    await waitFor(() =>
      expect(asked()[1]).toEqual({ "name[contains]": "ro,ck", search: "cog & co", sort: expect.any(String) }),
    );
  });

  describe("in the URL", () => {
    const lastParams = () => api.getAllEntities.mock.lastCall?.[1];
    const row = { id: "1", name: "Sprocket" };

    it("opens with the page, page size, sort and search of a link", async () => {
      api.getAllEntities.mockResolvedValue(page([row], 60));
      window.history.replaceState(null, "", "/?page=2&pageSize=10&sort=-name&search=spro&name[contains]=o");
      renderList();
      await screen.findByRole("cell", { name: "Sprocket" });
      expect(api.getAllEntities).toHaveBeenCalledTimes(1);
      const filters = { "name[contains]": ["o"] };
      expect(lastParams()).toEqual({ page: 2, pageSize: 10, sort: "-name", search: "spro", filters });
      expect(screen.getByRole("searchbox")).toHaveValue("spro");
      expect(screen.getByRole("columnheader", { name: /Name/ })).toHaveAttribute("aria-sort", "descending");
      expect(screen.getByText("Page 2 of 6")).toBeInTheDocument();
    });

    it("keeps what changes in the history entry it has, and tells a record's page where it was", async () => {
      api.getAllEntities.mockResolvedValue(page([row], 60));
      window.history.replaceState(null, "", "/?name[contains]=o");
      const user = userEvent.setup();
      renderList();
      await screen.findByRole("cell", { name: "Sprocket" });
      const entries = window.history.length;
      const shown = () => Object.fromEntries(new URLSearchParams(window.location.search));

      await user.click(screen.getByRole("button", { name: "Next" }));
      expect(shown()).toEqual({ "name[contains]": "o", page: "2" });
      // A new sort or search starts on the first page again, and keeps the filters.
      await user.click(within(screen.getByRole("columnheader", { name: /Name/ })).getByRole("button"));
      expect(shown()).toEqual({ "name[contains]": "o", sort: "name" });
      await user.type(screen.getByRole("searchbox"), "50% %41");
      await waitFor(() => expect(shown()).toEqual({ "name[contains]": "o", sort: "name", search: "50% %41" }));
      expect(lastParams()).toMatchObject({ page: 1, sort: "name", search: "50% %41" });
      await user.click(screen.getByRole("button", { name: /Name contains o/ }));
      expect(shown()).toEqual({ sort: "name", search: "50% %41" });
      expect(window.history.length).toBe(entries);
    });

    it("follows the Back button, and a link to the whole list", async () => {
      api.getAllEntities.mockResolvedValue(page([row], 60));
      window.history.replaceState(null, "", "/?search=spro&page=2");
      renderList();
      await screen.findByRole("cell", { name: "Sprocket" });
      act(() => window.history.pushState(null, "", "/"));
      expect(screen.getByRole("searchbox")).toHaveValue("");
      await waitFor(() => expect(lastParams()).toEqual({ page: 1, pageSize: 25 }));
      act(() => window.history.back());
      await waitFor(() => expect(screen.getByRole("searchbox")).toHaveValue("spro"));
      expect(lastParams()).toEqual({ page: 2, pageSize: 25, search: "spro" });
    });

    it("shows a list for a query string that's broken, and the last page for one past it", async () => {
      api.getAllEntities.mockImplementation(async (_table, params) => page(params.page > 2 ? [] : [row], 30));
      window.history.replaceState(null, "", "/?page=9&pageSize=7&sort=nope&name[gte]=%&x[=&search=%E0%A4%A");
      renderList();
      await screen.findByRole("cell", { name: "Sprocket" });
      expect(lastParams()).toMatchObject({ page: 2, pageSize: 25 });
      expect(lastParams()).not.toHaveProperty("sort");
      expect(lastParams()).not.toHaveProperty("filters");
      expect(new URLSearchParams(window.location.search).get("page")).toBe("2");
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    });
  });

  describe("importing", () => {
    const file = () => new File(["name\nCog\n"], "gadgets.csv", { type: "text/csv" });
    const open = async (table = "gadgets") => {
      const user = userEvent.setup();
      renderList(table);
      await user.click(await screen.findByRole("button", { name: "Import CSV" }));
      const dialog = within(await screen.findByRole("dialog"));
      return { user, dialog };
    };

    it("sends the chosen file, says how many records there are now, and loads them", async () => {
      api.getAllEntities.mockResolvedValue(page([]));
      api.importEntities.mockResolvedValue({
        data: { responseObject: { created: 2, updated: 1 } },
        status: 200,
        problems: [],
      });
      const { user, dialog } = await open("parts");
      expect(dialog.getByText(/^Its first row names the columns/)).toHaveTextContent(
        "Needed: code, size. Optional: maker_id, counter_id.",
      );
      expect(dialog.getByRole("button", { name: "Import" })).toBeDisabled();

      const chosen = file();
      await user.upload(dialog.getByLabelText("CSV file"), chosen);
      await user.click(dialog.getByRole("checkbox"));
      const before = api.getAllEntities.mock.calls.length;
      await user.click(dialog.getByRole("button", { name: "Import" }));
      expect(api.importEntities).toHaveBeenLastCalledWith("parts", chosen, { update: true });
      await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
      expect(api.getAllEntities.mock.calls.length).toBe(before + 1);
    });

    it("stays open with every problem and its place when the file is refused, until there's another file", async () => {
      api.getAllEntities.mockResolvedValue(page([]));
      const problems = [{ row: 3, column: "name", message: "Required" }, { message: 'The file has no column "size"' }];
      api.importEntities.mockResolvedValue({ error: "Nothing was imported. …", status: 400, problems });
      const { user, dialog } = await open();
      await user.upload(dialog.getByLabelText("CSV file"), file());
      await user.click(dialog.getByRole("button", { name: "Import" }));
      const alert = await dialog.findByRole("alert");
      expect(
        within(alert)
          .getAllByRole("listitem")
          .map((item) => item.textContent),
      ).toEqual(["Row 3: name Required", 'The file has no column "size"']);
      await user.upload(dialog.getByLabelText("CSV file"), file());
      expect(dialog.queryByRole("alert")).not.toBeInTheDocument();

      // A failure that isn't about the file's rows, such as its size.
      api.importEntities.mockResolvedValue({ error: "The file is larger than 10 MB", status: 413, problems: [] });
      await user.click(dialog.getByRole("button", { name: "Import" }));
      expect(await dialog.findByRole("alert")).toHaveTextContent("The file is larger than 10 MB");
    });
  });

  it("shows an error state instead of the empty state when the first load fails, and retries", async () => {
    api.getAllEntities.mockResolvedValueOnce({ error: "The database isn't available", status: 503 });
    api.getAllEntities.mockResolvedValueOnce(page([{ id: "1", name: "Sprocket" }]));
    const user = userEvent.setup();
    renderList();

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Couldn't load gadgets");
    expect(alert).toHaveTextContent("The database isn't available");
    expect(screen.queryByText(/No gadgets yet/)).not.toBeInTheDocument();
    expect(screen.queryByText("0 rows")).not.toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();

    await user.click(within(alert).getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("cell", { name: "Sprocket" })).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("keeps the current rows on screen when a page change fails, and lets the user retry", async () => {
    api.getAllEntities.mockResolvedValueOnce(page([{ id: "1", name: "Sprocket" }], 30));
    api.getAllEntities.mockResolvedValueOnce({ error: "The database isn't available", status: 503 });
    api.getAllEntities.mockResolvedValueOnce(page([{ id: "26", name: "Widget" }], 30));
    const user = userEvent.setup();
    renderList();

    expect(await screen.findByRole("cell", { name: "Sprocket" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Next" }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Couldn't load gadgets");
    expect(alert).toHaveTextContent("The database isn't available");
    expect(screen.getByRole("cell", { name: "Sprocket" })).toBeInTheDocument();
    expect(screen.queryByText(/No gadgets yet/)).not.toBeInTheDocument();
    expect(screen.queryByText("0 rows")).not.toBeInTheDocument();

    await user.click(within(alert).getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("cell", { name: "Widget" })).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(api.getAllEntities).toHaveBeenLastCalledWith("gadgets", { page: 2, pageSize: 25 });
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

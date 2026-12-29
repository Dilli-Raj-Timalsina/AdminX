import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { defineEntity } from "adminxjs/entities";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Route, Router, Switch } from "wouter";
import { memoryLocation } from "wouter/memory-location";

import { type AdminConfig, ConfigContext } from "@/lib/config";
import { recordHref } from "@/lib/utils";
import RecordPage from "@/pages/record-page";

const api = vi.hoisted(() => ({ getEntity: vi.fn(), editEntity: vi.fn(), deleteEntity: vi.fn() }));
vi.mock("@/lib/api", () => api);

const gadgets = defineEntity({
  key: "gadgets",
  fields: [
    { key: "id", dbConfig: { type: "varchar" } },
    { key: "name", dbConfig: { type: "varchar" } },
    { key: "notes", dbConfig: { type: "text", nullable: true } },
    {
      key: "size",
      dbConfig: { type: "varchar" },
      inputOptions: { selectOptions: [{ label: "Extra large", value: "xl" }] },
    },
    { key: "specs", dbConfig: { type: "jsonb" } },
  ],
});

const makers = defineEntity({
  key: "makers",
  fields: [
    { key: "id", dbConfig: { type: "varchar", columnName: "code" } },
    { key: "fullName", dbConfig: { type: "varchar" } },
  ],
});
const counters = defineEntity({ key: "counters", fields: [{ key: "hits", dbConfig: { type: "integer" } }] });
/** Refers to a maker, and to a counter, which has no name. It has no name of its own either. */
const orders = defineEntity({
  key: "orders",
  fields: [
    { key: "makerId", dbConfig: { type: "varchar", references: "makers", onDelete: "cascade" } },
    { key: "counterId", dbConfig: { type: "uuid", references: "counters", nullable: true } },
  ],
});

const config: AdminConfig = {
  title: "AdminX",
  version: "0.0.0-test",
  paths: { api: "/api", admin: "/admin", docs: null, mcp: null, health: null, llmsTxt: null },
  entities: [gadgets, makers, counters, orders],
};

const sprocket = { id: "g1", name: "Sprocket", notes: "First line\nSecond line", size: "xl", specs: { teeth: 12 } };
const found = (row: Record<string, unknown>) => ({ data: { success: true, responseObject: row }, status: 200 });

const renderRecord = (path = "/gadgets/g1") => {
  const location = memoryLocation({ path, record: true });
  render(
    <ConfigContext.Provider value={config}>
      <Router hook={location.hook}>
        <Switch>
          <Route path="/:table/list">The list</Route>
          <Route path="/:table/:id" component={RecordPage} />
        </Switch>
      </Router>
    </ConfigContext.Provider>,
  );
  return location;
};

/** The value shown next to a label. */
const shownFor = (label: string) => screen.getByText(label, { selector: "dt" }).nextElementSibling as HTMLElement;

beforeEach(() => {
  for (const mock of Object.values(api)) mock.mockReset();
});

describe("the record page", () => {
  it("links back to the list as it was, when it was opened from there", async () => {
    api.getEntity.mockResolvedValue(found(sprocket));
    window.history.replaceState({ list: "?page=2&search=50%25" }, "");
    renderRecord();
    await screen.findByRole("heading", { name: "Sprocket" });
    expect(screen.getByRole("link", { name: "Gadgets" })).toHaveAttribute("href", "/gadgets/list?page=2&search=50%25");
    act(() => window.history.replaceState(null, ""));
    expect(screen.getByRole("link", { name: "Gadgets" })).toHaveAttribute("href", "/gadgets/list");
  });

  it("shows every field, with whole text, option labels and indented JSON", async () => {
    api.getEntity.mockResolvedValue(found(sprocket));
    renderRecord();
    expect(screen.getByRole("status")).toHaveTextContent("Loading gadget…");

    expect(await screen.findByRole("heading", { name: "Sprocket" })).toBeInTheDocument();
    expect(api.getEntity).toHaveBeenCalledWith("g1", "gadgets", undefined);
    expect(shownFor("ID")).toHaveTextContent("g1");
    expect(shownFor("Notes").textContent).toBe("First line\nSecond line");
    expect(shownFor("Size")).toHaveTextContent("Extra large");
    expect(shownFor("Specs").textContent).toBe('{\n  "teeth": 12\n}');
    expect(screen.getByRole("link", { name: "Gadgets" })).toHaveAttribute("href", "/gadgets/list");
  });

  it("says when a value is empty", async () => {
    api.getEntity.mockResolvedValue(found({ ...sprocket, notes: null }));
    renderRecord();
    await screen.findByRole("heading", { name: "Sprocket" });
    expect(shownFor("Notes")).toHaveTextContent("Empty");
  });

  // 404: no such record. 400: an id the column can't hold, such as "abc" for a uuid.
  it.each([404, 400])("says a record isn't found when the API answers %i", async (status) => {
    api.getEntity.mockResolvedValue({ error: "Nope", status });
    renderRecord("/gadgets/gone");
    expect(await screen.findByText("Gadget not found")).toBeInTheDocument();
    expect(screen.getByText(/has the id “gone”/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "See all gadgets" })).toHaveAttribute("href", "/gadgets/list");
    expect(screen.queryByRole("button", { name: "Delete" })).not.toBeInTheDocument();
  });

  it("offers to try again after another error", async () => {
    api.getEntity.mockResolvedValueOnce({ error: "The database isn't available", status: 503 });
    api.getEntity.mockResolvedValueOnce(found(sprocket));
    renderRecord();
    expect(await screen.findByText("The database isn't available")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("heading", { name: "Sprocket" })).toBeInTheDocument();
  });

  it("shows the new values after an edit", async () => {
    api.getEntity.mockResolvedValueOnce(found(sprocket));
    api.getEntity.mockResolvedValueOnce(found({ ...sprocket, name: "Cog" }));
    api.editEntity.mockResolvedValue({ data: {}, status: 200 });
    renderRecord();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Edit" }));
    const name = screen.getByLabelText("Name");
    await user.clear(name);
    await user.type(name, "Cog");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(await screen.findByRole("heading", { name: "Cog" })).toBeInTheDocument();
    expect(api.editEntity).toHaveBeenCalledWith("g1", "gadgets", { name: "Cog" });
  });

  it("returns to the list once the record is deleted, and stays when deleting fails", async () => {
    api.getEntity.mockResolvedValue(found(sprocket));
    api.deleteEntity.mockResolvedValueOnce({ error: "Still in use", status: 409 });
    api.deleteEntity.mockResolvedValueOnce({ data: {}, status: 200 });
    const location = renderRecord();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Delete" }));
    const dialog = screen.getByRole("alertdialog", { name: "Delete Sprocket?" });
    const confirm = () => within(dialog).getByRole("button", { name: "Delete" });

    await user.click(confirm());
    await waitFor(() => expect(confirm()).toBeEnabled());
    expect(screen.queryByText("The list")).not.toBeInTheDocument();

    await user.click(confirm());
    expect(await screen.findByText("The list")).toBeInTheDocument();
    expect(api.deleteEntity).toHaveBeenLastCalledWith("g1", "gadgets");
    // Replaced, so going back doesn't lead to the deleted record.
    expect(location.history).toEqual(["/gadgets/list"]);
  });

  it("shows the records it refers to by name, as links to their pages", async () => {
    const maker = { code: "a/b", full_name: "Acme" };
    api.getEntity.mockResolvedValue(
      found({ id: "o1", maker_id: "a/b", maker, counter_id: "c1", counter: { id: "c1", hits: 5 } }),
    );
    renderRecord("/orders/o1");
    expect(await screen.findByRole("link", { name: "5" })).toHaveAttribute("href", "/counters/c1");
    expect(api.getEntity).toHaveBeenCalledWith("o1", "orders", "maker,counter");
    // An order has no name, so its page is called after what it is.
    expect(screen.getByRole("heading", { name: "Order" })).toBeInTheDocument();

    api.getEntity.mockResolvedValue(found(maker));
    await userEvent.click(within(shownFor("Maker")).getByRole("link", { name: "Acme" }));
    expect(await screen.findByRole("heading", { name: "Acme" })).toBeInTheDocument();
    expect(api.getEntity).toHaveBeenLastCalledWith("a/b", "makers", undefined);
  });

  it("shows the id of a record that wasn't found, and that nothing is referred to", async () => {
    api.getEntity.mockResolvedValue(
      found({ id: "o1", maker_id: "gone", maker: null, counter_id: null, counter: null }),
    );
    renderRecord("/orders/o1");
    await screen.findByText("gone");
    expect(shownFor("Maker")).toHaveTextContent("gone");
    expect(within(shownFor("Maker")).queryByRole("link")).not.toBeInTheDocument();
    expect(shownFor("Counter")).toHaveTextContent("Empty");
  });

  it("says what deleting it does to the records that refer to it", async () => {
    api.getEntity.mockResolvedValue(found({ code: "m1", full_name: "Acme" }));
    renderRecord("/makers/m1");
    await userEvent.click(await screen.findByRole("button", { name: "Delete" }));
    expect(screen.getByRole("alertdialog", { name: "Delete Acme?" })).toHaveTextContent(
      "This can't be undone. The orders that belong to it are deleted too.",
    );
  });

  it.each(["a/b", "50%", "a%2Fb", "what? #1", "naïve id"])("opens the record with the id %j", async (id) => {
    api.getEntity.mockResolvedValue(found({ ...sprocket, id }));
    renderRecord(recordHref("gadgets", id));
    await screen.findByRole("heading", { name: "Sprocket" });
    expect(api.getEntity).toHaveBeenCalledWith(id, "gadgets", undefined);
  });
});

import { render, screen, waitFor, within } from "@testing-library/react";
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

const config: AdminConfig = {
  title: "AdminX",
  version: "0.0.0-test",
  paths: { api: "/api", admin: "/admin", docs: null, mcp: null, health: null, llmsTxt: null },
  entities: [gadgets],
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
  it("shows every field, with whole text, option labels and indented JSON", async () => {
    api.getEntity.mockResolvedValue(found(sprocket));
    renderRecord();
    expect(screen.getByRole("status")).toHaveTextContent("Loading gadget…");

    expect(await screen.findByRole("heading", { name: "Sprocket" })).toBeInTheDocument();
    expect(api.getEntity).toHaveBeenCalledWith("g1", "gadgets");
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

  it.each(["a/b", "50%", "a%2Fb", "what? #1", "naïve id"])("opens the record with the id %j", async (id) => {
    api.getEntity.mockResolvedValue(found({ ...sprocket, id }));
    renderRecord(recordHref("gadgets", id));
    await screen.findByRole("heading", { name: "Sprocket" });
    expect(api.getEntity).toHaveBeenCalledWith(id, "gadgets");
  });
});

import { render, screen, waitFor } from "@testing-library/react";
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

const config: AdminConfig = {
  title: "AdminX",
  version: "0.0.0-test",
  paths: { api: "/api", admin: "/admin", docs: null, mcp: null, health: null, llmsTxt: null },
  entities: [gadgets],
};

/** A page of rows, as the list endpoint answers. */
const page = (rows: Array<Record<string, unknown>>, total = rows.length) => ({
  data: { success: true, responseObject: { rows, total, page: 1, pageSize: 25 } },
  status: 200,
});

const renderList = () =>
  render(
    <ConfigContext.Provider value={config}>
      <Router hook={memoryLocation({ path: "/gadgets/list" }).hook}>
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
});

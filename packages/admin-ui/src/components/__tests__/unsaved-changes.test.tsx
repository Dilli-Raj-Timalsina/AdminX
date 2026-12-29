import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { defineEntity } from "adminxjs/entities";
import type { ReactElement } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Link, Route, Router, Switch } from "wouter";
import { memoryLocation } from "wouter/memory-location";

import { EditDialog } from "@/components/edit-dialog";
import { type AdminConfig, ConfigContext } from "@/lib/config";
import { aroundNav } from "@/lib/leave-guard";
import CreatePage from "@/pages/create-page";

const api = vi.hoisted(() => ({ createEntity: vi.fn(), editEntity: vi.fn() }));
vi.mock("@/lib/api", () => api);

const named = (key: string) =>
  defineEntity({
    key,
    fields: [
      { key: "id", dbConfig: { type: "varchar" } },
      { key: "name", dbConfig: { type: "varchar" } },
    ],
  });
const [gadgets, makers] = [named("gadgets"), named("makers")];
const config = { entities: [gadgets, makers] } as unknown as AdminConfig;

const show = (page: ReactElement, path = "/") => {
  const { hook, history } = memoryLocation({ path, record: true });
  render(
    <ConfigContext.Provider value={config}>
      <Router hook={hook} aroundNav={aroundNav}>
        {page}
      </Router>
    </ConfigContext.Provider>,
  );
  return history;
};

const question = () => screen.queryByRole("alertdialog", { name: "Discard your changes?" });
const answer = (name: "Keep editing" | "Discard") => userEvent.click(screen.getByRole("button", { name }));
/** Whether the browser would ask before it reloads or closes the page. */
const asksToUnload = () => !window.dispatchEvent(new Event("beforeunload", { cancelable: true }));

beforeEach(() => {
  api.createEntity.mockReset().mockResolvedValue({ status: 201 });
  api.editEntity.mockReset().mockResolvedValue({ status: 200 });
});

describe("the edit dialog", () => {
  const dialog = () => screen.queryByRole("dialog", { name: "Edit Gadget" });
  const open = async () => {
    show(<EditDialog entity={gadgets} initialData={{ id: "g1", name: "Sprocket" }} />);
    await userEvent.click(screen.getByRole("button", { name: "Edit" }));
    return screen.getByLabelText("Name");
  };
  const waysOut = {
    Escape: () => userEvent.keyboard("{Escape}"),
    "a click outside": () => userEvent.click(document.querySelector("[data-state=open].fixed.inset-0") as Element),
    "its close button": () => userEvent.click(screen.getByRole("button", { name: "Close" })),
  };

  it.each(Object.entries(waysOut))("closes at once with %s when nothing changed", async (_name, leave) => {
    const name = await open();
    await userEvent.type(name, "s{Backspace}");
    await leave();
    expect(question()).toBeNull();
    expect(dialog()).toBeNull();
  });

  it.each(Object.entries(waysOut))("asks before %s throws away changes", async (_name, leave) => {
    const name = await open();
    await userEvent.type(name, " 2");
    await leave();
    expect(question()).toBeVisible();

    await answer("Keep editing");
    expect(question()).toBeNull();
    expect(name).toHaveValue("Sprocket 2");
    await waitFor(() => expect(name).toHaveFocus());

    await leave();
    await answer("Discard");
    expect(question()).toBeNull();
    expect(dialog()).toBeNull();
    expect(asksToUnload()).toBe(false);

    await userEvent.click(screen.getByRole("button", { name: "Edit" }));
    expect(screen.getByLabelText("Name")).toHaveValue("Sprocket");
  });

  it("can be answered with the keyboard, and keeps the changes unless told otherwise", async () => {
    const name = await open();
    await userEvent.type(name, " 2{Escape}");
    expect(screen.getByRole("button", { name: "Keep editing" })).toHaveFocus();
    await userEvent.keyboard("{Escape}");
    expect(question()).toBeNull();
    await waitFor(() => expect(name).toHaveFocus());
    expect(name).toHaveValue("Sprocket 2");

    await userEvent.keyboard("{Escape}{Tab}{Enter}");
    expect(dialog()).toBeNull();
  });

  it("doesn't ask once the changes are saved, and still does after a save that failed", async () => {
    const name = await open();
    await userEvent.type(name, " 2");
    api.editEntity.mockResolvedValueOnce({ status: 500, error: "Internal server error" });
    await userEvent.click(screen.getByRole("button", { name: "Save changes" }));
    expect(asksToUnload()).toBe(true);
    await userEvent.keyboard("{Escape}");
    await answer("Keep editing");

    await userEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(dialog()).toBeNull());
    expect(question()).toBeNull();
    expect(asksToUnload()).toBe(false);
  });
});

describe("the create page", () => {
  const open = () =>
    show(
      <>
        <Link href="/gadgets/list">Browse</Link>
        <Link href="/makers/create">New maker</Link>
        <Switch>
          <Route path="/:table/list">The list</Route>
          <Route path="/:table/create" component={CreatePage} />
        </Switch>
      </>,
      "/gadgets/create",
    );

  it("is left at once when nothing was entered", async () => {
    open();
    expect(asksToUnload()).toBe(false);
    await userEvent.click(screen.getByRole("link", { name: "Browse" }));
    expect(screen.getByText("The list")).toBeVisible();
  });

  it("asks before a link throws away what was entered", async () => {
    const history = open();
    const name = screen.getByLabelText("Name");
    await userEvent.type(name, "Sprocket");
    expect(asksToUnload()).toBe(true);

    await userEvent.click(screen.getByRole("link", { name: "Browse" }));
    await answer("Keep editing");
    expect(history).toEqual(["/gadgets/create"]);
    expect(name).toHaveValue("Sprocket");
    await waitFor(() => expect(name).toHaveFocus());

    await userEvent.click(screen.getByRole("link", { name: "Browse" }));
    await answer("Discard");
    expect(screen.getByText("The list")).toBeVisible();
    expect(history).toEqual(["/gadgets/create", "/gadgets/list"]);
    expect(asksToUnload()).toBe(false);
  });

  it("starts with an empty form for another entity, which is asked about again", async () => {
    open();
    await userEvent.type(screen.getByLabelText("Name"), "Sprocket");
    await userEvent.click(screen.getByRole("link", { name: "New maker" }));
    await answer("Discard");
    expect(screen.getByRole("heading", { name: "Create Makers" })).toBeVisible();
    expect(screen.getByLabelText("Name")).toHaveValue("");
    expect(asksToUnload()).toBe(false);

    await userEvent.type(screen.getByLabelText("Name"), "Ada");
    await userEvent.click(screen.getByRole("link", { name: "Browse" }));
    expect(question()).toBeVisible();
  });

  it("goes to the list without a question once the record is saved", async () => {
    open();
    await userEvent.type(screen.getByLabelText("Name"), "Sprocket");
    await userEvent.type(screen.getByLabelText("ID"), "g1");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("The list")).toBeVisible();
    expect(question()).toBeNull();
    expect(asksToUnload()).toBe(false);
  });
});

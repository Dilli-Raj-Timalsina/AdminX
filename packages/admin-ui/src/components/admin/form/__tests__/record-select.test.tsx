import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type IEntity, defineEntity } from "adminxjs/entities";
import { useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { RecordSelect } from "@/components/admin/form/record-select";
import type { ListParams } from "@/lib/api";
import { type AdminConfig, ConfigContext } from "@/lib/config";
import type { Row } from "@/lib/records";

const api = vi.hoisted(() => ({ getAllEntities: vi.fn(), getEntity: vi.fn() }));
vi.mock("@/lib/api", () => api);

const users = defineEntity({
  key: "users",
  fields: [
    { key: "name", dbConfig: { type: "varchar" } },
    { key: "email", dbConfig: { type: "varchar", unique: true } },
  ],
});
/** Has nothing to search in, and nothing that names a record. */
const readings = defineEntity({
  key: "readings",
  fields: [
    { key: "id", dbConfig: { type: "integer" } },
    { key: "value", dbConfig: { type: "float" } },
  ],
});
const config = { entities: [users, readings] } as unknown as AdminConfig;

const NAMES = ["Ada Lovelace", "Ada Yonath", "Alan Turing", "Grace Hopper"];
const user = (name: string, index: number): Row => ({ id: `u${index}`, name, email: `${index}@example.com` });
let rows: Row[];

/** Answers as the list endpoint does: the rows whose name contains the search, a page at a time. */
const answer = ({ search = "", page, pageSize }: ListParams) => {
  const found = rows.filter((row) => !search || String(row.name).toLowerCase().includes(search.toLowerCase()));
  const shown = found.slice((page - 1) * pageSize, page * pageSize);
  return { status: 200, data: { responseObject: { rows: shown, total: found.length } } };
};
const requests = () => api.getAllEntities.mock.calls.map(([, { page, search }]) => [page, search]);

beforeEach(() => {
  rows = NAMES.map(user);
  api.getAllEntities.mockReset().mockImplementation(async (_table, params) => answer(params));
  api.getEntity.mockReset().mockResolvedValue({ status: 404, error: "Record not found" });
});

type PickerProps = { target?: IEntity; initial?: string; record?: Row; optional?: boolean; onChange?: () => void };

/** The picker with a label, as in a form, which keeps what's chosen. */
function Picker({
  target = users,
  initial = "",
  onChange,
  ...props
}: PickerProps & { onChange?: (id: string) => void }) {
  const [value, setValue] = useState(initial);
  const handleChange = (id: string) => {
    setValue(id);
    onChange?.(id);
  };
  return (
    <ConfigContext.Provider value={config}>
      <label htmlFor="author">Author</label>
      <RecordSelect id="author" target={target} value={value} onChange={handleChange} {...props} />
    </ConfigContext.Provider>
  );
}
// The list makes the rest of the page inert while it's open, so the button is found whether it's hidden or not.
const button = () => screen.getByRole("combobox", { name: "Author", hidden: true });
const options = () => screen.queryAllByRole("option").map((option) => option.textContent);
const activeOption = (box: HTMLElement) => {
  const id = box.getAttribute("aria-activedescendant");
  return id && document.getElementById(id)?.textContent;
};

describe("RecordSelect", () => {
  it("offers records by name, with what tells them apart, and gives the id of the one that's chosen", async () => {
    const onChange = vi.fn();
    render(<Picker onChange={onChange} />);
    expect(button()).toHaveTextContent("Choose a user");
    expect(api.getAllEntities).not.toHaveBeenCalled();

    await userEvent.click(button());
    const list = await screen.findByRole("listbox", { name: "Users" });
    await userEvent.click(await within(list).findByRole("option", { name: /^Ada Yonath/ }));
    expect(api.getAllEntities).toHaveBeenCalledWith("users", expect.objectContaining({ sort: "name", page: 1 }));
    expect(onChange.mock.calls).toEqual([["u1"]]);
    expect(button()).toHaveTextContent("Ada Yonath");
    await waitFor(() => expect(screen.queryByRole("listbox")).not.toBeInTheDocument());
    expect(button()).toHaveFocus();

    // It opens at the one that's chosen.
    await userEvent.click(button());
    const chosen = await screen.findByRole("option", { selected: true });
    expect(chosen).toHaveTextContent("Ada Yonath1@example.com");
    expect(activeOption(screen.getByRole("combobox", { name: "Search users" }))).toBe(chosen.textContent);
  });

  it("works with the keyboard alone, and searches once typing pauses", async () => {
    const onChange = vi.fn();
    render(<Picker onChange={onChange} />);
    await userEvent.tab();
    await userEvent.keyboard("{Enter}");
    const box = await screen.findByRole("combobox", { name: "Search users" });
    expect(box).toHaveFocus();
    await waitFor(() => expect(options()).toHaveLength(4));
    // Nothing is chosen by accident.
    await userEvent.keyboard("{Enter}");
    expect(onChange).not.toHaveBeenCalled();

    await userEvent.type(box, "ada");
    // The list still shows what was there before the search, so Enter waits for it.
    await userEvent.keyboard("{Enter}");
    expect(onChange).not.toHaveBeenCalled();
    await waitFor(() => expect(options()).toHaveLength(2));
    expect(requests()).toEqual([
      [1, ""],
      [1, "ada"],
    ]);
    expect(activeOption(box)).toMatch(/^Ada Lovelace/);
    await userEvent.keyboard("{ArrowDown}{ArrowDown}{ArrowUp}{ArrowDown}");
    expect(activeOption(box)).toMatch(/^Ada Yonath/);
    await userEvent.keyboard("{Enter}");
    expect(onChange.mock.calls).toEqual([["u1"]]);
  });

  it("closes with Escape, and changes nothing", async () => {
    const onChange = vi.fn();
    render(<Picker onChange={onChange} />);
    await userEvent.click(button());
    await screen.findByRole("listbox");
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("listbox")).not.toBeInTheDocument());
    expect(onChange).not.toHaveBeenCalled();
  });

  it("lets go of the record when the field can be empty", async () => {
    const onChange = vi.fn();
    render(<Picker onChange={onChange} initial="u3" record={user("Grace Hopper", 3)} optional />);
    expect(button()).toHaveTextContent("Grace Hopper");
    expect(api.getEntity).not.toHaveBeenCalled();
    await userEvent.click(button());
    await screen.findByRole("option", { name: /^Grace/ });
    expect(options()[0]).toBe("None");
    await userEvent.click(screen.getByRole("option", { name: "None" }));
    expect(onChange.mock.calls).toEqual([[""]]);
    expect(button()).toHaveTextContent("Choose a user");
  });

  it("loads more records when asked, or when the arrow keys get to the end, once each", async () => {
    rows = Array.from({ length: 45 }, (_, index) => user(`Person ${String(index).padStart(2, "0")}`, index));
    render(<Picker />);
    await userEvent.click(button());
    expect(await screen.findByText("20 of 45 users")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Show more" }));
    expect(await screen.findByText("40 of 45 users")).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "Search users" })).toHaveFocus();

    let finish: () => void = () => {};
    api.getAllEntities.mockImplementationOnce(async (_table, params) => {
      await new Promise<void>((resolve) => {
        finish = resolve;
      });
      return answer(params);
    });
    await userEvent.keyboard("{ArrowDown>43/}"); // To the 40th, and on.
    finish();
    await waitFor(() => expect(options()).toHaveLength(45));
    expect(requests()).toEqual([
      [1, ""],
      [2, ""],
      [3, ""],
    ]);
    expect(screen.queryByRole("button", { name: "Show more" })).not.toBeInTheDocument();
    expect(new Set(options()).size).toBe(45);
  });

  it("ignores the answer to a search that typing has gone past", async () => {
    render(<Picker />);
    await userEvent.click(button());
    const box = await screen.findByRole("combobox", { name: "Search users" });
    await waitFor(() => expect(options()).toHaveLength(4));
    let finish: () => void = () => {};
    api.getAllEntities.mockImplementationOnce(async (_table, params) => {
      await new Promise<void>((resolve) => {
        finish = resolve;
      });
      return answer(params);
    });
    await userEvent.type(box, "a");
    await waitFor(() => expect(requests()).toContainEqual([1, "a"]));
    await userEvent.type(box, "lan");
    await waitFor(() => expect(options()).toEqual(["Alan Turing2@example.com"]));
    finish();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(options()).toEqual(["Alan Turing2@example.com"]);
  });

  it("reads the name of a record that it only has the id of, and shows the id when there's no such record", async () => {
    api.getEntity.mockResolvedValueOnce({ status: 200, data: { responseObject: user("Alan Turing", 2) } });
    const { unmount } = render(<Picker initial="u2" />);
    expect(button()).toHaveTextContent("u2");
    await waitFor(() => expect(button()).toHaveTextContent("Alan Turing"));
    expect(api.getEntity.mock.calls).toEqual([["u2", "users"]]);
    unmount();

    render(<Picker initial="gone" />);
    await waitFor(() => expect(api.getEntity).toHaveBeenCalledTimes(2));
    expect(button()).toHaveTextContent("gone");
  });

  it("tells screen readers how many records there are", async () => {
    render(<Picker />);
    await userEvent.click(button());
    const box = await screen.findByRole("combobox", { name: "Search users" });
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent(/^4 users$/));
    await userEvent.type(box, "grace");
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent(/^1 user$/));
  });

  it("says when there's nothing to choose, and why it can't load", async () => {
    rows = [];
    const { unmount } = render(<Picker />);
    await userEvent.click(button());
    expect(await screen.findByText("No users yet")).toBeInTheDocument();
    await userEvent.type(screen.getByRole("combobox", { name: "Search users" }), "zzz");
    expect(await screen.findByText("No users match “zzz”")).toBeInTheDocument();
    unmount();

    api.getAllEntities.mockResolvedValue({ status: 503, error: "The database isn't ready" });
    render(<Picker />);
    await userEvent.click(button());
    expect(await screen.findByText("The users couldn't be loaded: The database isn't ready")).toBeInTheDocument();
  });

  it("has no search box for an entity with nothing to search in: the list takes the keys", async () => {
    rows = [
      { id: 1, value: 20.5 },
      { id: 2, value: 21 },
    ];
    const onChange = vi.fn();
    render(<Picker target={readings} onChange={onChange} />);
    await userEvent.click(button());
    const list = await screen.findByRole("listbox", { name: "Readings" });
    await waitFor(() => expect(options()).toEqual(["20.51", "212"])); // The value, and the id below it.
    expect(screen.queryByRole("combobox", { name: "Search readings" })).not.toBeInTheDocument();
    expect(list).toHaveFocus();
    await userEvent.keyboard("{ArrowDown}{ArrowDown}{Enter}");
    expect(onChange.mock.calls).toEqual([["2"]]);
    expect(button()).toHaveTextContent("21");
  });
});

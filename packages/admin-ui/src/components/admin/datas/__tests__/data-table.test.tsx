import type { PaginationState, SortingState } from "@tanstack/react-table";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { defineEntity } from "adminxjs/entities";
import { useMemo, useState } from "react";
import { describe, expect, it, vi } from "vitest";

import { generateColumns } from "../columns";
import { DataTable } from "../data-table";

const LETTERS = ["a", "b", "c", "d", "e", "f"];

const letters = defineEntity({
  key: "letters",
  fields: [
    ...LETTERS.map((key) => ({
      key,
      dbConfig: { type: "varchar" as const },
      inputOptions: { label: `Column ${key}` },
    })),
    { key: "extra", dbConfig: { type: "jsonb" }, inputOptions: { label: "Extra" } },
  ],
});

// In an order no sort would give, so a table that sorted or cut the rows itself would show it.
const rows = ["m", "a", "z"].map((a, index) => ({ id: String(index), a, b: "x", extra: { n: index } }));

/** Shows the table as the list page does, holding its page and sort, and reports each state it's in. */
const renderTable = ({ rowCount = rows.length, pageSize = 25 } = {}) => {
  const seen = vi.fn<(state: { pagination: PaginationState; sorting: SortingState }) => void>();
  const onDelete = vi.fn();
  const Page = () => {
    const [pagination, setPagination] = useState<PaginationState>({ pageIndex: 0, pageSize });
    const [sorting, setSorting] = useState<SortingState>([]);
    const columns = useMemo(() => generateColumns(letters, [letters], { onUpdated: () => {}, onDelete }), []);
    seen({ pagination, sorting });
    return (
      <DataTable
        columns={columns}
        data={rows}
        rowCount={rowCount}
        pagination={pagination}
        onPaginationChange={setPagination}
        sorting={sorting}
        onSortingChange={setSorting}
      />
    );
  };
  render(<Page />);
  const state = () => seen.mock.lastCall?.[0];
  return { onDelete, pagination: () => state()?.pagination, sorting: () => state()?.sorting };
};

const header = (name: string) => screen.getByRole("columnheader", { name });
const sortBy = (name: string) => within(header(name)).getByRole("button");
/** The first column's values, top to bottom. */
const firstColumn = () =>
  screen
    .getAllByRole("row")
    .slice(1)
    .map((row) => within(row).getAllByRole("cell")[1].textContent);

describe("sorting", () => {
  it("goes from ascending to descending to unsorted, and leaves the rows as the API sent them", async () => {
    const user = userEvent.setup();
    const { sorting } = renderTable();
    expect(header("Column a")).not.toHaveAttribute("aria-sort");

    await user.click(sortBy("Column a"));
    expect(sorting()).toEqual([{ id: "a", desc: false }]);
    expect(header("Column a")).toHaveAttribute("aria-sort", "ascending");
    expect(firstColumn()).toEqual(["m", "a", "z"]);

    await user.click(sortBy("Column a"));
    expect(sorting()).toEqual([{ id: "a", desc: true }]);
    expect(header("Column a")).toHaveAttribute("aria-sort", "descending");

    await user.click(sortBy("Column a"));
    expect(sorting()).toEqual([]);
    expect(header("Column a")).not.toHaveAttribute("aria-sort");
  });

  it("replaces the sort on a click, and adds to it on a shift-click, up to five columns", async () => {
    const user = userEvent.setup();
    const { sorting } = renderTable();
    await user.click(sortBy("Column a"));
    await user.click(sortBy("Column b"));
    expect(sorting()).toEqual([{ id: "b", desc: false }]);

    await user.keyboard("{Shift>}");
    for (const letter of ["a", "c", "d", "e"]) await user.click(sortBy(`Column ${letter}`));
    expect(sorting()?.map(({ id }) => id)).toEqual(["b", "a", "c", "d", "e"]);
    // The API takes five, so a sixth pushes the first one out.
    await user.click(sortBy("Column f"));
    await user.keyboard("{/Shift}");
    expect(sorting()?.map(({ id }) => id)).toEqual(["a", "c", "d", "e", "f"]);
  });

  it("offers it only for the columns the API can sort by", () => {
    renderTable();
    expect(within(header("Extra")).queryByRole("button")).not.toBeInTheDocument();
    expect(within(header("Actions")).queryByRole("button")).not.toBeInTheDocument();
  });
});

describe("pages", () => {
  it("moves through the pages the row count gives, without cutting the rows itself", async () => {
    const user = userEvent.setup();
    const { pagination } = renderTable({ rowCount: 21, pageSize: 10 });
    const previous = screen.getByRole("button", { name: "Previous" });
    const next = screen.getByRole("button", { name: "Next" });
    expect(screen.getByText("Page 1 of 3")).toBeInTheDocument();
    expect(screen.getByText("1–10 of 21")).toBeInTheDocument();
    expect(previous).toBeDisabled();

    await user.click(next);
    await user.click(next);
    expect(pagination()).toEqual({ pageIndex: 2, pageSize: 10 });
    expect(screen.getByText("21–21 of 21")).toBeInTheDocument();
    expect(next).toBeDisabled();
    expect(firstColumn()).toHaveLength(rows.length);

    await user.click(previous);
    expect(pagination()).toEqual({ pageIndex: 1, pageSize: 10 });
  });

  it("keeps the first row on screen when the page size changes", async () => {
    const user = userEvent.setup();
    const { pagination } = renderTable({ rowCount: 100, pageSize: 10 });
    for (let page = 0; page < 3; page++) await user.click(screen.getByRole("button", { name: "Next" }));
    await user.click(screen.getByRole("combobox", { name: "Rows per page" }));
    await user.click(screen.getByRole("option", { name: "25" }));
    expect(pagination()).toEqual({ pageIndex: 1, pageSize: 25 });
  });
});

describe("columns", () => {
  it("hides and shows a column from the menu, which leaves out the actions", async () => {
    const user = userEvent.setup();
    renderTable();
    await user.click(screen.getByRole("button", { name: "Columns" }));
    expect(screen.getAllByRole("menuitemcheckbox").map((item) => item.textContent)).toEqual([
      "id",
      ...LETTERS,
      "extra",
    ]);
    await user.click(screen.getByRole("menuitemcheckbox", { name: "b" }));
    expect(screen.queryByText("Column b")).not.toBeInTheDocument();
    expect(screen.getByText("Column a")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Columns", hidden: true }));
    const item = screen.getByRole("menuitemcheckbox", { name: "b" });
    expect(item).toHaveAttribute("aria-checked", "false");
    await user.click(item);
    expect(screen.getByText("Column b")).toBeInTheDocument();
  });

  it("gives each row's own record to its actions", async () => {
    const user = userEvent.setup();
    const { onDelete } = renderTable();
    await user.click(screen.getAllByRole("button", { name: "Delete" })[1]);
    expect(onDelete).toHaveBeenCalledWith(rows[1]);
  });
});

import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { defineEntity } from "adminxjs/entities";
import { describe, expect, it, vi } from "vitest";

import { FormBuilder } from "@/components/admin/form/form-builder";

const entity = defineEntity({
  key: "gadgets",
  fields: [
    {
      key: "name",
      dbConfig: { type: "varchar" },
      inputOptions: { label: "Name", required: true },
      saveOptions: { trim: true },
    },
    { key: "notes", dbConfig: { type: "text", nullable: true }, inputOptions: { label: "Notes" } },
    { key: "stock", dbConfig: { type: "integer" }, inputOptions: { label: "Stock" } },
    { key: "active", dbConfig: { type: "boolean" }, inputOptions: { label: "Active" } },
    { key: "dueOn", dbConfig: { type: "date", nullable: true }, inputOptions: { label: "Due on" } },
    { key: "seenAt", dbConfig: { type: "timestamptz", nullable: true }, inputOptions: { label: "Seen at" } },
    { key: "meta", dbConfig: { type: "jsonb", nullable: true }, inputOptions: { label: "Meta" } },
    { key: "ownerId", dbConfig: { type: "uuid", nullable: true }, inputOptions: { label: "Owner" } },
    {
      key: "tags",
      dbConfig: { type: "jsonb" },
      inputOptions: {
        type: "multi-select",
        label: "Tags",
        selectOptions: [
          { label: "Red", value: "red" },
          { label: "Blue", value: "blue" },
        ],
      },
    },
    {
      key: "status",
      dbConfig: { type: "varchar" },
      inputOptions: {
        label: "Status",
        selectOptions: [
          { label: "Draft", value: "draft" },
          { label: "Live", value: "live" },
        ],
      },
    },
    { key: "serial", dbConfig: { type: "varchar", nullable: true }, inputOptions: { label: "Serial", readOnly: true } },
  ],
});

describe("FormBuilder", () => {
  it("renders the right input for each field type", () => {
    render(<FormBuilder entity={entity} onSubmit={vi.fn()} />);

    expect(screen.getByLabelText("Name").tagName).toBe("INPUT");
    expect(screen.getByLabelText("Notes").tagName).toBe("TEXTAREA");
    expect(screen.getByLabelText("Stock")).toHaveAttribute("type", "number");
    expect(screen.getByLabelText("Stock")).toHaveAttribute("min", "-2147483648");
    expect(screen.getByLabelText("Stock")).toHaveAttribute("max", "2147483647");
    expect(screen.getByRole("checkbox", { name: "Active" })).toBeInTheDocument();
    expect(screen.getByLabelText("Due on")).toHaveAttribute("type", "date");
    expect(screen.getByLabelText("Seen at")).toHaveAttribute("type", "datetime-local");
    expect(screen.getByLabelText("Meta").tagName).toBe("TEXTAREA");
    expect(screen.getByLabelText("Owner")).toHaveAttribute("spellcheck", "false");
    expect(screen.getByRole("group", { name: "Tags" })).toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: "Red" })).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "Status" })).toBeInTheDocument();
  });

  it("passes a field's rules on to its input", async () => {
    const rated = defineEntity({
      key: "ratings",
      fields: [
        { key: "stars", dbConfig: { type: "smallint" }, saveOptions: { min: 1, max: 5 } },
        { key: "email", dbConfig: { type: "varchar" }, saveOptions: { format: "email" } },
      ],
    });
    const onSubmit = vi.fn();
    render(<FormBuilder entity={rated} onSubmit={onSubmit} />);
    const [stars, email] = [screen.getByLabelText("Stars"), screen.getByLabelText("Email")];
    expect(stars).toHaveAttribute("min", "1");
    expect(stars).toHaveAttribute("max", "5");
    expect(email).toHaveAttribute("inputmode", "email");

    await userEvent.type(stars, "6");
    await userEvent.type(email, "ada");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Stars must be at most 5")).toBeInTheDocument();
    expect(screen.getByText("Email must be an email address, such as ada@example.com")).toBeInTheDocument();
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("leaves out read-only fields when creating, and shows them disabled when editing", () => {
    const { unmount } = render(<FormBuilder entity={entity} onSubmit={vi.fn()} />);
    expect(screen.queryByLabelText("Serial")).not.toBeInTheDocument();
    unmount();

    render(<FormBuilder entity={entity} mode="edit" initialData={{ serial: "S-1" }} onSubmit={vi.fn()} />);
    expect(screen.getByLabelText("Serial")).toBeDisabled();
    expect(screen.getByLabelText("Serial")).toHaveValue("S-1");
  });

  it("shows a message under each invalid input and doesn't submit", async () => {
    const onSubmit = vi.fn();
    render(<FormBuilder entity={entity} onSubmit={onSubmit} />);

    await userEvent.type(screen.getByLabelText("Stock"), "1.5");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(await screen.findByText("Name is required")).toBeInTheDocument();
    expect(screen.getByText("Enter a whole number")).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "Status" })).toHaveAttribute("aria-invalid", "true");
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("submits the converted values", async () => {
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    render(<FormBuilder entity={entity} onSubmit={onSubmit} submitLabel="Create" />);

    await userEvent.type(screen.getByLabelText("Name"), "  Widget ");
    await userEvent.type(screen.getByLabelText("Stock"), "7");
    await userEvent.click(screen.getByRole("checkbox", { name: "Active" }));
    await userEvent.click(screen.getByRole("checkbox", { name: "Blue" }));
    await userEvent.click(screen.getByRole("combobox", { name: "Status" }));
    await userEvent.click(within(await screen.findByRole("listbox")).getByRole("option", { name: "Live" }));
    await userEvent.click(screen.getByRole("button", { name: "Create" }));

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit).toHaveBeenCalledWith({
      name: "Widget",
      notes: null,
      stock: 7,
      active: true,
      due_on: null,
      seen_at: null,
      meta: null,
      owner_id: null,
      tags: ["blue"],
      status: "live",
    });
  });

  it("puts the API's field errors on their inputs", async () => {
    const onSubmit = vi
      .fn()
      .mockResolvedValue({ status: 400, error: "Invalid", fieldErrors: { name: "Name is taken" } });
    render(<FormBuilder entity={entity} onSubmit={onSubmit} />);

    await userEvent.type(screen.getByLabelText("Name"), "Widget");
    await userEvent.type(screen.getByLabelText("Stock"), "1");
    await userEvent.click(screen.getByRole("combobox", { name: "Status" }));
    await userEvent.click(within(await screen.findByRole("listbox")).getByRole("option", { name: "Draft" }));
    await userEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(await screen.findByText("Name is taken")).toBeInTheDocument();
  });

  it("edits: sends only what changed, and calls onUnchanged when nothing did", async () => {
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    const onUnchanged = vi.fn();
    const record = { name: "Widget", stock: 3, active: false, tags: [], status: "draft" };
    render(
      <FormBuilder entity={entity} mode="edit" initialData={record} onSubmit={onSubmit} onUnchanged={onUnchanged} />,
    );

    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(onUnchanged).toHaveBeenCalledTimes(1));
    expect(onSubmit).not.toHaveBeenCalled();

    await userEvent.clear(screen.getByLabelText("Stock"));
    await userEvent.type(screen.getByLabelText("Stock"), "9");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith({ stock: 9 }));
  });
});

import { render as renderAlone, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { defineEntity } from "adminxjs/entities";
import type { ReactElement } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { FormBuilder } from "@/components/admin/form/form-builder";
import { type AdminConfig, ConfigContext } from "@/lib/config";

const api = vi.hoisted(() => ({ getAllEntities: vi.fn(), getEntity: vi.fn() }));
vi.mock("@/lib/api", () => api);

const people = defineEntity({ key: "people", fields: [{ key: "name", dbConfig: { type: "varchar" } }] });
const rooms = defineEntity({
  key: "rooms",
  fields: [
    { key: "id", dbConfig: { type: "integer" } },
    { key: "name", dbConfig: { type: "varchar" } },
  ],
});
const config = { entities: [people, rooms] } as unknown as AdminConfig;
const render = (form: ReactElement) =>
  renderAlone(<ConfigContext.Provider value={config}>{form}</ConfigContext.Provider>);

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

  it("shows API errors for fields without an input above the Save button", async () => {
    const tickets = defineEntity({
      key: "tickets",
      fields: [
        { key: "subject", dbConfig: { type: "varchar" } },
        { key: "source", dbConfig: { type: "varchar" }, inputOptions: { hidden: true } },
        { key: "reference", dbConfig: { type: "varchar" }, inputOptions: { readOnly: true } },
      ],
    });
    const onSubmit = vi.fn().mockResolvedValue({
      status: 400,
      error: "Invalid input",
      fieldErrors: { source: "Required", reference: "Required" },
    });
    render(<FormBuilder entity={tickets} onSubmit={onSubmit} />);

    await userEvent.type(screen.getByLabelText("Subject"), "Printer jammed");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));

    const alert = await screen.findByRole("alert");
    expect(within(alert).getByText("Source: Required")).toBeInTheDocument();
    expect(within(alert).getByText("Reference: Required")).toBeInTheDocument();
  });

  describe("with fields that refer to other records", () => {
    const visits = defineEntity({
      key: "visits",
      fields: [
        { key: "personId", dbConfig: { type: "uuid", references: "people" } },
        { key: "roomId", dbConfig: { type: "integer", references: "rooms", nullable: true } },
        // Someone who'd rather type the id.
        {
          key: "guideId",
          dbConfig: { type: "uuid", references: "people", nullable: true },
          inputOptions: { type: "uuid" },
        },
      ],
    });
    const records: Record<string, object[]> = {
      people: [{ id: "p1", name: "Ada" }],
      rooms: [{ id: 7, name: "Attic" }],
    };
    const choose = async (label: string, name: string) => {
      await userEvent.click(screen.getByRole("combobox", { name: label }));
      await userEvent.click(await screen.findByRole("option", { name }));
      await waitFor(() => expect(screen.queryByRole("listbox")).not.toBeInTheDocument());
    };
    beforeEach(() => {
      api.getAllEntities.mockImplementation(async (table: string) => ({
        status: 200,
        data: { responseObject: { rows: records[table], total: 1 } },
      }));
    });

    it("chooses them by name, and sends their ids as the API takes them", async () => {
      const onSubmit = vi.fn().mockResolvedValue(undefined);
      render(<FormBuilder entity={visits} onSubmit={onSubmit} />);
      await userEvent.click(screen.getByRole("button", { name: "Save" }));
      expect(await screen.findByText("Person is required")).toBeInTheDocument();
      expect(screen.getByRole("combobox", { name: "Person" })).toHaveAttribute("aria-invalid", "true");
      expect(screen.getByRole("textbox", { name: "Guide" })).toHaveValue("");

      await choose("Person", "Ada");
      await choose("Room", "Attic");
      await userEvent.click(screen.getByRole("button", { name: "Save" }));
      await waitFor(() => expect(onSubmit).toHaveBeenCalledWith({ person_id: "p1", room_id: 7, guide_id: null }));
    });

    it("edits: shows the names that came with the record, and sends only a new choice", async () => {
      const onSubmit = vi
        .fn()
        .mockResolvedValue({ status: 409, error: "Conflict", fieldErrors: { room_id: "No room has the id 7" } });
      const visit = { id: "v1", person_id: "p1", person: records.people[0], room_id: 3, room: { id: 3, name: "Hall" } };
      render(<FormBuilder entity={visits} mode="edit" initialData={visit} onSubmit={onSubmit} />);
      expect(screen.getByRole("combobox", { name: "Person" })).toHaveTextContent("Ada");
      expect(screen.getByRole("combobox", { name: "Room" })).toHaveTextContent("Hall");
      expect(api.getEntity).not.toHaveBeenCalled();

      await choose("Room", "Attic");
      await userEvent.click(screen.getByRole("button", { name: "Save" }));
      await waitFor(() => expect(onSubmit).toHaveBeenCalledWith({ room_id: 7 }));
      // Someone deleted the room in the meantime.
      expect(await screen.findByText("No room has the id 7")).toBeInTheDocument();
      expect(screen.getByRole("combobox", { name: "Room" })).toHaveFocus();
    });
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

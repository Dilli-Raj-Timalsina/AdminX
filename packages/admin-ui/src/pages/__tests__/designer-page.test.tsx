import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { defineEntity } from "adminxjs/entities";
import { describe, expect, it } from "vitest";

import { type AdminConfig, ConfigContext } from "@/lib/config";
import DesignerPage from "@/pages/designer-page";

const users = defineEntity({ key: "users", fields: [{ key: "name", dbConfig: { type: "varchar" } }] });

/** Chooses an option of a select, by its label and the option's text. */
const choose = async (label: string, option: string) => {
  await userEvent.click(screen.getByRole("combobox", { name: label }));
  await userEvent.click(await screen.findByRole("option", { name: option }));
};

describe("the entity designer", () => {
  it("makes a field that refers to another entity", async () => {
    render(
      <ConfigContext.Provider value={{ entities: [users] } as unknown as AdminConfig}>
        <DesignerPage />
      </ConfigContext.Provider>,
    );
    expect(screen.queryByRole("tab", { name: "Relations" })).not.toBeInTheDocument();
    await userEvent.type(screen.getByLabelText(/^Entity Key/), "notes");
    await userEvent.click(screen.getByRole("tab", { name: "Fields" }));
    await userEvent.click(screen.getByRole("button", { name: "Add Field" }));
    await userEvent.type(screen.getByLabelText(/^Field Key/), "authorId");
    expect(screen.queryByRole("combobox", { name: "When That's Deleted" })).not.toBeInTheDocument();

    await choose("Refers To", "Users");
    expect(screen.getByRole("combobox", { name: /^DB Type/ })).toHaveTextContent("UUID");
    expect(screen.getByRole("combobox", { name: /^Input Type/ })).toHaveTextContent("Record picker");
    expect(screen.queryByText(/^Select Options/)).not.toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: "Can Be Empty" })).not.toBeChecked();
    expect(screen.queryByLabelText("Default")).not.toBeInTheDocument();
    await choose("When That's Deleted", "Keep this record, and empty this field");
    expect(screen.getByRole("checkbox", { name: "Can Be Empty" })).toBeChecked();

    await userEvent.click(screen.getByRole("button", { name: "Show Preview" }));
    await userEvent.click(screen.getByRole("tab", { name: "Preview" }));
    const code = screen.getByText(/defineEntity\(/).textContent ?? "";
    const definition = JSON.parse(code.slice(code.indexOf("defineEntity(") + 13, code.lastIndexOf(")")));
    expect(definition.fields[0].dbConfig).toMatchObject({
      type: "uuid",
      references: "users",
      onDelete: "set-null",
      nullable: true,
    });

    await userEvent.click(screen.getByRole("tab", { name: "Fields" }));
    await choose("Refers To", "Nothing: it holds a value of its own");
    expect(screen.queryByRole("combobox", { name: "When That's Deleted" })).not.toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: /^Input Type/ })).toHaveTextContent("UUID");
    expect(screen.getByLabelText("Default")).toHaveValue("");
  });
});

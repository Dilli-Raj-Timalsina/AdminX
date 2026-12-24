import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { defineEntity } from "adminxjs/entities";
import { describe, expect, it } from "vitest";
import { Router } from "wouter";
import { memoryLocation } from "wouter/memory-location";

import { type AdminConfig, ConfigContext } from "@/lib/config";
import ManageEntitiesPage from "@/pages/entities-page";

const users = defineEntity({ key: "users", fields: [{ key: "name", dbConfig: { type: "varchar" } }] });
const posts = defineEntity({
  key: "posts",
  fields: [
    { key: "title", dbConfig: { type: "varchar" } },
    { key: "authorId", dbConfig: { type: "uuid", references: "users", onDelete: "cascade" } },
    { key: "editorId", dbConfig: { type: "uuid", references: "users", nullable: true } },
  ],
});
const notes = defineEntity({ key: "notes", fields: [{ key: "text", dbConfig: { type: "text" } }] });

const renderPage = () =>
  render(
    <ConfigContext.Provider
      value={{ entities: [posts, users, notes], paths: { api: "/api" } } as unknown as AdminConfig}
    >
      <Router hook={memoryLocation({ path: "/entities" }).hook}>
        <ManageEntitiesPage />
      </Router>
    </ConfigContext.Provider>,
  );
const items = () => screen.getAllByRole("listitem").map((item) => item.textContent);

describe("the entity viewer", () => {
  it("shows what an entity refers to and what refers to it, and goes from one to the other", async () => {
    renderPage();
    expect(items()).toEqual([
      "author_id refers to Users. Deleting one deletes its posts too.",
      "editor_id refers to Users. One can't be deleted while posts refer to it.",
    ]);
    expect(screen.getByRole("row", { name: /^Author author_id uuid select/ })).toHaveTextContent("refers to users");

    await userEvent.click(within(screen.getAllByRole("listitem")[0]).getByRole("button", { name: "Users" }));
    expect(screen.getByRole("tab", { name: "User" })).toHaveAttribute("aria-selected", "true");
    expect(items()).toEqual(["Posts refer to it in author_id.", "Posts refer to it in editor_id."]);
    expect(
      screen.getByText(
        "Deleting one: It can't be deleted while posts refer to it. The posts that belong to it are deleted too.",
      ),
    ).toBeInTheDocument();
  });

  it("says when an entity has no relations", async () => {
    renderPage();
    await userEvent.click(screen.getByRole("tab", { name: "Note" }));
    expect(screen.getByText("None")).toBeInTheDocument();
  });
});

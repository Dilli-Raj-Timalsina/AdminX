import { expect, test } from "@playwright/test";

test("the entity viewer lists the entities and their fields", async ({ page }) => {
  await page.goto("/admin/entities");
  await expect(page.getByRole("heading", { name: "Entity Definitions" })).toBeVisible();

  await page.getByRole("tab", { name: "Book" }).click();
  const panel = page.getByRole("tabpanel");
  await expect(panel.getByText("/api/books")).toBeVisible();
  await expect(panel.getByRole("cell", { name: "isbn", exact: true })).toBeVisible();
  await expect(panel.getByRole("cell", { name: "in_print", exact: true })).toBeVisible();
});

test("the docs page renders the API", async ({ page }) => {
  await page.goto("/api-docs/");
  await expect(page.locator(".swagger-ui")).toBeVisible();
  await expect(page.getByRole("heading", { name: /AdminX Playground API/ })).toBeVisible();
  await expect(page.locator(".opblock-tag", { hasText: "books" }).first()).toBeVisible();
});

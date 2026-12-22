import { expect, test } from "@playwright/test";

import { EntityViewerPage } from "../pages/entity-viewer-page";

test("the entity viewer lists the entities and their fields", async ({ page }) => {
  const entityViewer = new EntityViewerPage(page);
  await entityViewer.goto();
  await expect(entityViewer.heading).toBeVisible();

  await entityViewer.selectEntity("Book");
  await expect(entityViewer.apiPath("/api/books")).toBeVisible();
  await expect(entityViewer.field("isbn")).toBeVisible();
  await expect(entityViewer.field("in_print")).toBeVisible();
});

test("the docs page renders the API", async ({ page }) => {
  await page.goto("/api-docs/");
  await expect(page.locator(".swagger-ui")).toBeVisible();
  await expect(page.getByRole("heading", { name: /AdminX Playground API/ })).toBeVisible();
  await expect(page.locator(".opblock-tag", { hasText: "books" }).first()).toBeVisible();
});

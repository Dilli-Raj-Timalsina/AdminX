import { expect, test } from "@playwright/test";

import { uniqueName } from "./books";

test("shows a toast for the error a validate rule returns", async ({ page }) => {
  await page.goto("/admin/books/create");
  await page.getByLabel("Title").fill(uniqueName("price"));
  await page.getByLabel("Genre").click();
  await page.getByRole("option", { name: "Fiction", exact: true }).click();
  await page.getByRole("group", { name: "Formats" }).getByLabel("Hardcover").click();
  await page.getByLabel("Price").fill("-5");
  await page.getByRole("button", { name: "Save" }).click();

  await expect(page.locator("[data-sonner-toast][data-type='error']")).toContainText("Price can't be negative");
  // The form stays, so the user can fix the value.
  await expect(page).toHaveURL(/\/admin\/books\/create$/);
});

test("shows a toast when a unique value is already taken", async ({ page, request }) => {
  const isbn = uniqueName("isbn");
  const response = await request.post("/api/books", {
    data: { title: uniqueName("first"), genre: "science", formats: ["ebook"], price: 1, in_print: true, isbn },
  });
  expect(response.status()).toBe(201);

  await page.goto("/admin/books/create");
  await page.getByLabel("Title").fill(uniqueName("second"));
  await page.getByLabel("ISBN").fill(isbn);
  await page.getByLabel("Genre").click();
  await page.getByRole("option", { name: "Science" }).click();
  await page.getByRole("group", { name: "Formats" }).getByLabel("E-book").click();
  await page.getByLabel("Price").fill("2");
  await page.getByRole("button", { name: "Save" }).click();

  await expect(page.locator("[data-sonner-toast][data-type='error']")).toContainText(/already|exists|unique|isbn/i);
  await expect(page).toHaveURL(/\/admin\/books\/create$/);
});

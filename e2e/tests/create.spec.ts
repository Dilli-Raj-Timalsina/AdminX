import { expect, test } from "@playwright/test";

import { bookRows, findBooks, searchBooks, uniqueName } from "./books";

test("creates a record from a form with defaults, and finds it in the list", async ({ page, request }) => {
  const title = uniqueName("create");

  await page.goto("/admin/books/create");
  await page.getByLabel("Title").fill(title);
  await page.getByLabel("Genre").click();
  await page.getByRole("option", { name: "Technology" }).click();
  await page.getByRole("group", { name: "Formats" }).getByLabel("Paperback").click();
  await page.getByLabel("Price").fill("24.5");
  await page.getByLabel("Published on").fill("2024-01-02");
  // It's checked by default. An unchecked box must save as false, not be missing, which would save the default.
  await expect(page.getByRole("checkbox", { name: "In print" })).toBeChecked();
  await page.getByRole("checkbox", { name: "In print" }).uncheck();
  await page.getByRole("button", { name: "Save" }).click();

  await expect(page.getByText("Record created successfully")).toBeVisible();
  await expect(page).toHaveURL(/\/admin\/books\/list$/);

  await searchBooks(page, title);
  await expect(bookRows(page)).toHaveCount(1);
  await expect(bookRows(page).first()).toContainText(title);

  const [book] = await findBooks(request, title);
  expect(book).toMatchObject({
    title,
    genre: "technology",
    formats: ["paperback"],
    price: 24.5,
    in_print: false,
    published_on: "2024-01-02",
  });
});

import { expect, test } from "@playwright/test";

import { bookRows, createBook, findBooks, searchBooks, uniqueName } from "./books";

test("a record has a page of its own, which survives a reload and deletes it", async ({ page, request }) => {
  const title = uniqueName("record");
  await createBook(request, { title, price: 12.5 });
  const [book] = await findBooks(request, title);

  await searchBooks(page, title);
  await bookRows(page).first().getByRole("link", { name: "View" }).click();
  await expect(page).toHaveURL(new RegExp(`/admin/books/${book.id}$`));
  await expect(page.getByRole("heading", { name: title })).toBeVisible();

  await page.reload();
  await expect(page.getByRole("heading", { name: title })).toBeVisible();
  await expect(page.getByRole("definition").filter({ hasText: "Fiction" })).toBeVisible();
  await expect(page.getByRole("definition").filter({ hasText: "12.5" })).toBeVisible();

  await page.getByRole("button", { name: "Delete" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Delete" }).click();
  await expect(page).toHaveURL(`/admin/books/list?search=${title}`); // where it was opened
  expect(await findBooks(request, title)).toEqual([]);

  // The record's link still opens, and says that it's gone.
  await page.goto(`/admin/books/${book.id}`);
  await expect(page.getByText("Book not found")).toBeVisible();
});

test("an id that isn't one shows that the record isn't found", async ({ page }) => {
  await page.goto("/admin/books/not-a-uuid");
  await expect(page.getByText("Book not found")).toBeVisible();
});

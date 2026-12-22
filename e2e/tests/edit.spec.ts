import { expect, test } from "@playwright/test";

import { bookRows, createBook, findBooks, searchBooks, uniqueName } from "./books";

test("edits a record from the list and shows the new values", async ({ page, request }) => {
  const title = uniqueName("edit");
  const newTitle = `${title}-renamed`;
  await createBook(request, { title, price: 10 });

  await searchBooks(page, title);
  await expect(bookRows(page)).toHaveCount(1);
  await bookRows(page).first().getByRole("button", { name: "Edit" }).click();

  const dialog = page.getByRole("dialog", { name: "Edit Book" });
  await dialog.getByLabel("Title").fill(newTitle);
  await dialog.getByLabel("Price").fill("99");
  await dialog.getByRole("button", { name: "Save changes" }).click();

  await expect(page.getByText("Record updated successfully")).toBeVisible();
  await expect(dialog).toBeHidden();

  // The list reloads with the new values: the search still matches, because the new title starts with the old one.
  await expect(bookRows(page)).toHaveCount(1);
  await expect(bookRows(page).first()).toContainText(newTitle);
  await expect(bookRows(page).first()).toContainText("99");

  const [book] = await findBooks(request, title);
  expect(book).toMatchObject({ title: newTitle, price: 99 });
});

import { expect, test } from "@playwright/test";

import { bookRows, createBook, findBooks, searchBooks, uniqueName } from "./books";

// Regression test: the delete dialog once always removed the last row, whichever Delete button was clicked.
test("deletes only the row whose Delete button was clicked", async ({ page, request }) => {
  const prefix = uniqueName("delete");
  const titles = [`${prefix}-a`, `${prefix}-b`, `${prefix}-c`];
  for (const title of titles) await createBook(request, { title });

  await searchBooks(page, prefix);
  await expect(bookRows(page)).toHaveCount(3);

  // Delete whichever row is first on screen, whatever the list's order.
  const firstRow = bookRows(page).first();
  const firstText = await firstRow.innerText();
  const deleted = titles.find((title) => firstText.includes(title));
  expect(deleted, `the first row (${firstText}) is one of the test's books`).toBeDefined();
  const kept = titles.filter((title) => title !== deleted);

  await firstRow.getByRole("button", { name: "Delete" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Delete" }).click();

  await expect(page.getByText("Record deleted successfully")).toBeVisible();
  await expect(bookRows(page)).toHaveCount(2);
  for (const title of kept) await expect(bookRows(page).filter({ hasText: title })).toHaveCount(1);
  await expect(bookRows(page).filter({ hasText: deleted as string })).toHaveCount(0);

  const remaining = (await findBooks(request, prefix)).map((book) => book.title).sort();
  expect(remaining).toEqual([...kept].sort());
});

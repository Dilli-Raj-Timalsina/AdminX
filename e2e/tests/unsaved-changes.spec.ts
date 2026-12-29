import { type Page, expect, test } from "@playwright/test";

import { bookRows, createBook, searchBooks, uniqueName } from "./books";

const question = (page: Page) => page.getByRole("alertdialog", { name: "Discard your changes?" });
const answer = (page: Page, name: "Keep editing" | "Discard") => question(page).getByRole("button", { name }).click();

/** Opens the create page from the list, so that there's a page to go back to. */
const openCreatePage = async (page: Page) => {
  await page.goto("/admin/books/list");
  await page.getByRole("link", { name: "New book" }).first().click();
  await expect(page).toHaveURL(/\/books\/create$/);
  return page.getByLabel("Title");
};

test("asks before a link or the Back button throws away a new record", async ({ page }) => {
  const title = await openCreatePage(page);
  await title.fill("Half a title");

  const leaveBy = {
    link: () => page.getByRole("link", { name: "Browse users" }).click(),
    back: () => page.evaluate(() => history.back()),
  };
  for (const leave of [leaveBy.link, leaveBy.back, leaveBy.back]) {
    await leave();
    await expect(question(page)).toBeVisible();
    await answer(page, "Keep editing");
    await expect(question(page)).toBeHidden();
    await expect(page).toHaveURL(/\/books\/create$/);
    await expect(title).toHaveValue("Half a title");
    await expect(title).toBeFocused();
  }

  await leaveBy.back();
  await answer(page, "Discard");
  await expect(page).toHaveURL(/\/books\/list$/);
  await expect(page.getByRole("heading", { name: "Books" })).toBeVisible();

  // The page is where it was in the history, and its form is empty.
  await page.goForward();
  await expect(page).toHaveURL(/\/books\/create$/);
  await expect(title).toHaveValue("");
  await leaveBy.link();
  await expect(page).toHaveURL(/\/users\/list$/);
});

test("lets the browser ask before the page is reloaded, only while something is entered", async ({ page }) => {
  const asked: string[] = [];
  page.on("dialog", async (dialog) => {
    asked.push(dialog.type());
    await dialog.accept();
  });
  const title = await openCreatePage(page);
  await title.fill("Half a title");
  await page.reload();
  expect(asked).toEqual(["beforeunload"]);
  await expect(title).toHaveValue("");
  await title.click();
  await page.reload();
  expect(asked).toHaveLength(1);
});

test("asks before a click outside the edit dialog throws away changes", async ({ page, request }) => {
  const title = uniqueName("unsaved");
  await createBook(request, { title });
  await searchBooks(page, title);
  await bookRows(page).first().getByRole("button", { name: "Edit" }).click();
  const dialog = page.getByRole("dialog", { name: "Edit Book" });
  const input = dialog.getByLabel("Title");
  await input.fill(`${title} again`);

  await page.mouse.click(5, 5);
  await expect(question(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(question(page)).toBeHidden();
  await expect(input).toHaveValue(`${title} again`);
  await expect(input).toBeFocused();

  await page.keyboard.press("Escape");
  await answer(page, "Discard");
  await expect(dialog).toBeHidden();
  await expect(bookRows(page).first().getByRole("button", { name: "Edit" })).toBeFocused();

  await page.keyboard.press("Enter");
  await expect(input).toHaveValue(title);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
});

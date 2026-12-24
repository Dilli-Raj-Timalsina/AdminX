import { type APIRequestContext, expect, test } from "@playwright/test";

import { BookCreatePage } from "../pages/book-create-page";
import { bookRows, createBook, findBooks, searchBooks } from "./books";
import { createRecord, listRows, searchList, uniqueName } from "./records";

const createUser = (request: APIRequestContext, name: string) =>
  createRecord(request, "users", { name, role: "user", email: `${name}@example.com`, is_active: true });

test("chooses a related record by its name, and finds the new record by that name", async ({ page, request }) => {
  const author = await createUser(request, uniqueName("author"));
  await createUser(request, uniqueName("another"));
  const title = uniqueName("written");

  const bookCreatePage = new BookCreatePage(page);
  await bookCreatePage.goto();
  await bookCreatePage.fillTitle(title);
  await bookCreatePage.selectGenre("Science");
  await bookCreatePage.selectFormat("E-book");
  await bookCreatePage.fillPrice("12");
  await bookCreatePage.chooseAuthor(author.name);
  await bookCreatePage.save();
  await expect(page.getByText("Record created successfully")).toBeVisible();

  // The list shows the author's name instead of an id.
  await searchBooks(page, author.name);
  await expect(bookRows(page)).toHaveCount(1);
  await expect(bookRows(page)).toContainText(title);
  expect(await findBooks(request, title)).toMatchObject([{ title, author_id: author.id }]);

  // So does the book's page, and the name leads to the author's.
  await bookRows(page).getByRole("link", { name: "View" }).click();
  await expect(page.getByRole("heading", { name: title })).toBeVisible();
  await page.getByRole("link", { name: author.name }).click();
  await expect(page.getByRole("heading", { name: author.name })).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`/admin/users/${author.id}$`));
});

test("changes a related record in the edit dialog with the keyboard, and lets go of it", async ({ page, request }) => {
  const before = await createUser(request, uniqueName("before"));
  const after = await createUser(request, uniqueName("after"));
  const title = uniqueName("edited");
  await createBook(request, { title, author_id: before.id });

  await searchBooks(page, title);
  const edit = bookRows(page).first().getByRole("button", { name: "Edit" });
  const dialog = page.getByRole("dialog", { name: "Edit Book" });
  const author = dialog.getByRole("combobox", { name: "Author" });
  const save = dialog.getByRole("button", { name: "Save changes" });

  await edit.click();
  await expect(author).toHaveText(before.name);
  await author.press("Enter");
  await page.keyboard.type(after.name);
  await expect(page.getByRole("option")).toHaveCount(1);
  await page.keyboard.press("Enter");
  await expect(author).toHaveText(after.name);
  await expect(author).toBeFocused();
  await save.click();
  await expect(dialog).toBeHidden();
  await expect(bookRows(page).first()).toContainText(after.name);
  expect(await findBooks(request, title)).toMatchObject([{ author_id: after.id }]);

  await edit.click();
  await author.click();
  await page.getByRole("option", { name: "None", exact: true }).click();
  await save.click();
  await expect(dialog).toBeHidden();
  await expect(bookRows(page).first()).not.toContainText(after.name);
  expect(await findBooks(request, title)).toMatchObject([{ author_id: null }]);
});

test("says what deleting does to the records that refer to it, and why it can't be done", async ({ page, request }) => {
  const user = await createUser(request, uniqueName("deleted"));
  const title = uniqueName("kept");
  await createBook(request, { title, author_id: user.id });
  const text = { is_published: false, title: uniqueName("text") };
  const post = await createRecord(request, "posts", { ...text, content: "A post", author_id: user.id });
  const insight = await createRecord(request, "insights", { ...text, description: "It", created_by: user.id });

  await searchList(page, "users", user.name);
  await listRows(page).first().getByRole("button", { name: "Delete" }).click();
  const dialog = page.getByRole("alertdialog", { name: `Delete ${user.name}?` });
  await expect(dialog).toContainText("It can't be deleted while insights refer to it.");
  await expect(dialog).toContainText("The posts that belong to it are deleted too.");
  await expect(dialog).toContainText("The books that refer to it stay, without it.");
  await dialog.getByRole("button", { name: "Delete" }).click();
  await expect(page.getByText("Can't delete this user: insights still refer to it.")).toBeVisible();

  expect((await request.delete(`/api/insights/${insight.id}`)).ok()).toBe(true);
  await dialog.getByRole("button", { name: "Delete" }).click();
  await expect(page.getByText("Record deleted successfully")).toBeVisible();
  expect((await request.get(`/api/posts/${post.id}`)).status()).toBe(404);
  expect(await findBooks(request, title)).toMatchObject([{ title, author_id: null }]);
});

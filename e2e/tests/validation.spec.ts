import { expect, test } from "@playwright/test";

import { BookCreatePage } from "../pages/book-create-page";
import { createBook, uniqueName } from "./books";

test("shows a toast for the error a validate rule returns", async ({ page }) => {
  const bookCreatePage = new BookCreatePage(page);
  await bookCreatePage.goto();
  await bookCreatePage.fillTitle(uniqueName("price"));
  await bookCreatePage.selectGenre("Fiction");
  await bookCreatePage.selectFormat("Hardcover");
  await bookCreatePage.fillPrice("-5");
  await bookCreatePage.save();

  await expect(bookCreatePage.errorToast).toContainText("Price can't be negative");
  // The form stays, so the user can fix the value.
  await expect(page).toHaveURL(/\/admin\/books\/create$/);
});

test("shows what a field's rules need, and saves once they're followed", async ({ page, request }) => {
  // The reviews entity is a JSON file, so its rules are the ones that JSON can hold.
  const book = await createBook(request, { title: uniqueName("reviewed") });
  const saves: string[] = [];
  page.on("request", (request) => {
    if (request.method() === "POST") saves.push(new URL(request.url()).pathname);
  });
  await page.goto("/admin/reviews/create");
  await page.getByLabel("Reviewer").fill("ada");
  await page.getByLabel("Rating").fill("6");
  await page.getByRole("button", { name: "Save" }).click();

  await expect(page.getByText("Book is required")).toBeVisible();
  await expect(page.getByText("Reviewer must be an email address, such as ada@example.com")).toBeVisible();
  await expect(page.getByText("Rating must be at most 5")).toBeVisible();
  expect(saves).toEqual([]);

  await page.getByRole("combobox", { name: "Book" }).click();
  await page.getByRole("combobox", { name: "Search books" }).fill(book.title);
  await page.getByRole("option", { name: book.title }).click();
  await page.getByLabel("Reviewer").fill(`${uniqueName("reviewer")}@example.com`);
  await page.getByLabel("Rating").fill("5");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Record created successfully")).toBeVisible();
  expect(saves).toEqual(["/api/reviews"]);
});

test("shows a toast when a unique value is already taken", async ({ page, request }) => {
  const isbn = uniqueName("isbn");
  const response = await request.post("/api/books", {
    data: { title: uniqueName("first"), genre: "science", formats: ["ebook"], price: 1, in_print: true, isbn },
  });
  expect(response.status()).toBe(201);

  const bookCreatePage = new BookCreatePage(page);
  await bookCreatePage.goto();
  await bookCreatePage.fillTitle(uniqueName("second"));
  await bookCreatePage.fillIsbn(isbn);
  await bookCreatePage.selectGenre("Science");
  await bookCreatePage.selectFormat("E-book");
  await bookCreatePage.fillPrice("2");
  await bookCreatePage.save();

  await expect(bookCreatePage.errorToast).toContainText(/already|exists|unique|isbn/i);
  await expect(page).toHaveURL(/\/admin\/books\/create$/);
});

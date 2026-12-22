import { expect, test } from "@playwright/test";

import { BookCreatePage } from "../pages/book-create-page";
import { uniqueName } from "./books";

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

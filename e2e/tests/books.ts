import { type APIRequestContext, type Page, expect } from "@playwright/test";

import { type Row, createRecord, searchList } from "./records";

export { listRows as bookRows, uniqueName } from "./records";

type Book = { title: string; genre?: string; price?: number; author_id?: string };

/** Creates a book through the API. */
export const createBook = (request: APIRequestContext, { genre = "fiction", price = 10, ...book }: Book) =>
  createRecord(request, "books", { genre, formats: ["ebook"], price, in_print: true, ...book });

/** The books whose text, or whose author's name, contains `search`, from the API. */
export const findBooks = async (request: APIRequestContext, search: string) => {
  const response = await request.get("/api/books", { params: { search, pageSize: 100 } });
  expect(response.ok()).toBe(true);
  const { responseObject } = await response.json();
  return responseObject.rows as Row[];
};

/** Opens the list of books, searches it, and waits until only the test's own rows show. */
export const searchBooks = (page: Page, search: string) => searchList(page, "books", search);

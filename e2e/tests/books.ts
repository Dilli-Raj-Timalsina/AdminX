import { type APIRequestContext, type Page, expect } from "@playwright/test";

let counter = 0;

/** A name no other test uses, so a test can search for its own rows. */
export const uniqueName = (label: string) => `e2e-${label}-${Date.now().toString(36)}-${counter++}`;

type Book = { title: string; genre?: string; price?: number };

/** Creates a book through the API, which is quicker than the form and not what the test is about. */
export const createBook = async (request: APIRequestContext, { title, genre = "fiction", price = 10 }: Book) => {
  const response = await request.post("/api/books", {
    data: { title, genre, formats: ["ebook"], price, in_print: true },
  });
  expect(response.status(), await response.text()).toBe(201);
};

/** The books whose text contains `search`, from the API. */
export const findBooks = async (request: APIRequestContext, search: string) => {
  const response = await request.get("/api/books", { params: { search, pageSize: 100 } });
  expect(response.ok()).toBe(true);
  const { responseObject } = await response.json();
  return responseObject.rows as Array<Record<string, any>>;
};

/** Opens the list of books, searches it, and waits until only the test's own rows show. */
export const searchBooks = async (page: Page, search: string) => {
  await page.goto("/admin/books/list");
  await page.getByPlaceholder("Search books…").fill(search);
  // The search runs once typing pauses, and until it does the table lists every book, other tests' too. Check all
  // rows in one go, so a click that follows can't land on a row from before the search.
  await expect
    .poll(async () => {
      const rows = await bookRows(page).allInnerTexts();
      return rows.length > 0 && rows.every((row) => row.includes(search));
    })
    .toBe(true);
};

/** The table's body rows: the ones with action buttons. */
export const bookRows = (page: Page) =>
  page.getByRole("row").filter({ has: page.getByRole("button", { name: "Delete" }) });

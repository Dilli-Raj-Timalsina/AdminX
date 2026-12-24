import { type APIRequestContext, type Page, expect } from "@playwright/test";

/** A record as the API returns it. */
export type Row = Record<string, any>;

let counter = 0;

/** A name no other test uses, so a test can search for its own rows. */
export const uniqueName = (label: string) => `e2e-${label}-${Date.now().toString(36)}-${counter++}`;

/** Creates a record through the API, which is quicker than the form and not what the test is about. */
export const createRecord = async (request: APIRequestContext, table: string, data: Row): Promise<Row> => {
  const response = await request.post(`/api/${table}`, { data });
  expect(response.status(), await response.text()).toBe(201);
  const { responseObject } = await response.json();
  return responseObject;
};

/** Opens a table's list, searches it, and waits until only the test's own rows show. */
export const searchList = async (page: Page, table: string, search: string) => {
  await page.goto(`/admin/${table}/list`);
  await page.getByPlaceholder(`Search ${table}…`).fill(search);
  // The search runs once typing pauses, and until it does the table lists every record, other tests' too. Check all
  // rows in one go, so a click that follows can't land on a row from before the search.
  await expect
    .poll(async () => {
      const rows = await listRows(page).allInnerTexts();
      return rows.length > 0 && rows.every((row) => row.includes(search));
    })
    .toBe(true);
};

/** The list's rows: the ones with action buttons. */
export const listRows = (page: Page) =>
  page.getByRole("row").filter({ has: page.getByRole("button", { name: "Delete" }) });

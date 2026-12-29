import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";

import { bookRows, findBooks, uniqueName } from "./books";

const HEADER = "title,genre,formats,price,in_print,published_on";
const csv = (...rows: string[]) => ({
  name: "books.csv",
  mimeType: "text/csv",
  buffer: Buffer.from([HEADER, ...rows, ""].join("\n")),
});

test("imports a CSV file once its mistakes are corrected, and exports the rows that a search finds", async ({
  page,
  request,
}) => {
  const name = uniqueName("csv");
  await page.goto("/admin/books/list");
  await page.getByRole("searchbox").fill(name);
  await expect(page.getByText(`No books match “${name}”`)).toBeVisible();

  await page.getByRole("button", { name: "Import CSV" }).click();
  const dialog = page.getByRole("dialog");
  const good = `"${name}, part one",technology,"paperback,ebook",24.5,yes,2024-01-02`;
  await dialog.getByLabel("CSV file").setInputFiles(csv(good, `${name} two,cooking,ebook,cheap,no,2024-01-02`));
  await dialog.getByRole("button", { name: "Import", exact: true }).click();
  await expect(dialog.getByRole("alert")).toContainText("Nothing was imported");
  await expect(dialog.getByRole("listitem").filter({ hasText: "Row 3: price" })).toBeVisible();
  await expect(dialog.getByRole("listitem").filter({ hasText: "Row 3: genre" })).toBeVisible();
  expect(await findBooks(request, name)).toEqual([]);

  await dialog.getByLabel("CSV file").setInputFiles(csv(good, `=${name} two,fiction,ebook,3,no,2024-01-02`));
  await dialog.getByRole("button", { name: "Import", exact: true }).click();
  await expect(page.getByText("Imported 2 books")).toBeVisible();
  await expect(bookRows(page)).toHaveCount(2);

  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("link", { name: "Export CSV" }).click(),
  ]);
  expect(download.suggestedFilename()).toBe("books.csv");
  const text = await readFile(await download.path(), "utf8");
  expect(text.trim().split("\r\n")).toHaveLength(3);
  expect(text).toContain(`"${name}, part one"`);
  expect(text).toContain(`'=${name} two`); // A spreadsheet shows it, and doesn't run it.
});

import { expect, test } from "@playwright/test";
import { createBook, searchBooks, uniqueName } from "./books";

test("books can be filtered by price and genre, and the filters survive a reload", async ({ page, request }) => {
  const name = uniqueName("filter");
  await createBook(request, { title: `${name} cheap`, genre: "fiction", price: 10 });
  await createBook(request, { title: `${name} dear`, genre: "fiction", price: 30 });
  await createBook(request, { title: `${name} science`, genre: "science", price: 10 });

  await searchBooks(page, name);
  await page.getByText("Filters", { exact: true }).click();
  await page.getByLabel("Price to").fill("20");
  await page.getByLabel("Price to").press("Enter");
  await page.getByRole("group", { name: "Genre" }).getByLabel("Fiction", { exact: true }).check();

  const cheap = page.getByRole("cell", { name: `${name} cheap` });
  await expect(cheap).toBeVisible();
  await expect(page.getByRole("cell", { name: `${name} dear` })).toHaveCount(0);
  await expect(page.getByRole("cell", { name: `${name} science` })).toHaveCount(0);

  await page.reload();
  await expect(page.getByRole("button", { name: /Price to 20/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /Genre is Fiction/ })).toBeVisible();
});

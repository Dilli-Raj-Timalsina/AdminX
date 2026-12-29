import { type Page, expect, test } from "@playwright/test";

import { bookRows, createBook, searchBooks, uniqueName } from "./books";

/** The numbers at the end of the titles on the screen, in the rows' order. */
const numbers = async (page: Page, name: string) => {
  const texts = await bookRows(page).allInnerTexts();
  return texts.map((text) => Number(text.split(`${name} `)[1]?.split(/\s/)[0]));
};

test("a list is as it was after opening a record, a reload and in another browser", async ({
  page,
  request,
  browser,
}) => {
  const name = uniqueName("state");
  for (let price = 1; price <= 12; price++) await createBook(request, { title: `${name} ${price}`, price });

  await searchBooks(page, name);
  await page.getByRole("combobox", { name: "Rows per page" }).click();
  await page.getByRole("option", { name: "10", exact: true }).click();
  await page.getByRole("button", { name: "Price" }).click();
  await expect(page.getByRole("columnheader", { name: "Price" })).toHaveAttribute("aria-sort", "ascending");
  await page.getByRole("button", { name: "Next" }).click();
  await expect.poll(() => numbers(page, name)).toEqual([11, 12]);
  const url = page.url();
  expect(Object.fromEntries(new URL(url).searchParams)).toEqual({
    page: "2",
    pageSize: "10",
    sort: "price",
    search: name,
  });

  const isTheSame = async (current: Page) => {
    await expect(current).toHaveURL(url);
    await expect.poll(() => numbers(current, name)).toEqual([11, 12]);
    await expect(current.getByRole("searchbox")).toHaveValue(name);
    await expect(current.getByText("Page 2 of 2")).toBeVisible();
  };

  const open = async () => {
    await bookRows(page).first().getByRole("link", { name: "View" }).click();
    await expect(page.getByRole("heading", { name: `${name} 11` })).toBeVisible();
  };
  await open();
  await page.goBack();
  await isTheSame(page);
  await open();
  await page.reload();
  await page.getByRole("main").getByRole("link", { name: "Books" }).click();
  await isTheSame(page);
  await page.reload();
  await isTheSame(page);

  const other = await browser.newPage();
  await other.goto(url);
  await isTheSame(other);
  await other.close();

  // The sidebar's link is to the whole list.
  await page.getByRole("link", { name: "Browse books" }).click();
  await expect(page).toHaveURL(/\/admin\/books\/list$/);
  await expect(page.getByRole("searchbox")).toHaveValue("");
});

test("a broken link shows a list", async ({ page, request }) => {
  await createBook(request, { title: uniqueName("broken") });
  await page.goto("/admin/books/list?page=x&pageSize=7&sort=nope,-formats&price[gte]=cheap&genre[in]=&search=%");
  await expect(
    bookRows(page)
      .first()
      .or(page.getByText(/No books match/)),
  ).toBeVisible();
  await expect(page.getByRole("alert")).toHaveCount(0);
});

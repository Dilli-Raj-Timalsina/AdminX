import { type Page, expect, test } from "@playwright/test";

import { bookRows, createBook, findBooks, uniqueName } from "./books";

const background = (page: Page) => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
const DARK = "rgb(10, 10, 10)";
const LIGHT = "rgb(255, 255, 255)";

const chooseTheme = async (page: Page, name: "System" | "Light" | "Dark") => {
  await page.getByRole("button", { name: "Theme" }).click();
  await page.getByRole("menuitemradio", { name }).click();
};

/**
 * The texts on the screen with a contrast below 4.5:1 with what's behind them, or below 3:1 when they're large, as WCAG
 * asks. Text of controls that are turned off doesn't count.
 */
const unreadable = (page: Page) =>
  page.evaluate(() => {
    type Color = [number, number, number, number];
    const parse = (color: string): Color => {
      const [r = 0, g = 0, b = 0, a = 1] = (color.match(/[\d.]+/g) ?? []).map(Number);
      return [r, g, b, a];
    };
    const over = ([r, g, b, a]: Color, [br, bg, bb]: Color): Color => [
      r * a + br * (1 - a),
      g * a + bg * (1 - a),
      b * a + bb * (1 - a),
      1,
    ];
    const luminance = ([r, g, b]: Color) => {
      const [lr, lg, lb] = [r, g, b].map((value) => {
        const part = value / 255;
        return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * lr + 0.7152 * lg + 0.0722 * lb;
    };
    const behind = (element: Element | null): Color => {
      if (!element) return parse(getComputedStyle(document.body).backgroundColor);
      const color = parse(getComputedStyle(element).backgroundColor);
      return color[3] === 1 ? color : over(color, behind(element.parentElement));
    };
    const found: string[] = [];
    const check = (element: Element, text: string, style: CSSStyleDeclaration) => {
      const back = behind(element);
      const [a, b] = [luminance(over(parse(style.color), back)), luminance(back)];
      const contrast = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
      const size = Number.parseFloat(style.fontSize);
      const isLarge = size >= 24 || (size >= 18.66 && Number(style.fontWeight) >= 700);
      if (contrast < (isLarge ? 3 : 4.5)) found.push(`${text.trim().slice(0, 40)}: ${contrast.toFixed(2)}`);
    };
    // What an open dialog or menu covers is hidden from everybody, so only what's on top counts.
    for (const element of document.querySelectorAll("body *")) {
      if (element.closest(":disabled, [aria-disabled=true], [data-disabled], [aria-hidden=true], .sr-only")) continue;
      if (!element.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
      const text = [...element.childNodes]
        .filter(({ nodeType }) => nodeType === Node.TEXT_NODE)
        .map(({ nodeValue }) => nodeValue);
      if (text.join("").trim()) check(element, text.join(""), getComputedStyle(element));
      if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) {
        if (element.value) check(element, element.value, getComputedStyle(element));
        else if (element.placeholder) {
          check(element, element.placeholder, getComputedStyle(element, "::placeholder"));
        }
      }
    }
    return found;
  });

test("the theme follows the system, until one is chosen and remembered", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/admin/");
  await expect(page.getByRole("heading").first()).toBeVisible();
  expect(await background(page)).toBe(DARK);
  await page.emulateMedia({ colorScheme: "light" });
  await expect.poll(() => background(page)).toBe(LIGHT);

  await chooseTheme(page, "Dark");
  await expect.poll(() => background(page)).toBe(DARK);
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).colorScheme)).toBe("dark");

  // The page is dark before any of the app's code has run, so it doesn't flash white.
  await page.route(/\/assets\/.*\.js$/, (route) => route.abort());
  await page.reload();
  expect(await background(page)).toBe(DARK);
  await expect(page.locator("#root")).toBeEmpty();
  await page.unroute(/\/assets\/.*\.js$/);

  await page.reload();
  await page.getByRole("button", { name: "Theme" }).click();
  await expect(page.getByRole("menuitemradio", { name: "Dark" })).toBeChecked();
  await page.getByRole("menuitemradio", { name: "System" }).click();
  await expect.poll(() => background(page)).toBe(LIGHT);
});

test.describe("in the dark", () => {
  test.use({ colorScheme: "dark" });

  const pages: Array<[string, (page: Page, id: string) => Promise<unknown>]> = [
    ["the dashboard", (page) => page.goto("/admin/")],
    ["the entity viewer", (page) => page.goto("/admin/entities")],
    ["the Connect page", (page) => page.goto("/admin/connect")],
    ["a record", (page, id) => page.goto(`/admin/books/${id}`)],
    ["a record that's gone", (page) => page.goto("/admin/books/nope")],
    ["an unknown page", (page) => page.goto("/admin/a/b/c")],
    [
      "a form with mistakes",
      async (page) => {
        await page.goto("/admin/books/create");
        await page.getByRole("button", { name: "Save" }).click();
        await expect(page.getByText("Title is required")).toBeVisible();
      },
    ],
    [
      "the record picker",
      async (page) => {
        await page.goto("/admin/books/create");
        await page.getByRole("combobox", { name: "Author" }).click();
        await expect(page.getByRole("option").first()).toBeVisible();
      },
    ],
    [
      "the designer with mistakes, and its toast",
      async (page) => {
        await page.goto("/admin/designer");
        await page.getByRole("tab", { name: "Fields" }).click();
        await page.getByRole("button", { name: "Add Field" }).click();
        await page.getByRole("button", { name: /Generate/ }).click();
        await expect(page.getByText(/marked in red first/)).toBeVisible();
      },
    ],
  ];
  for (const [name, open] of pages) {
    test(`${name} is readable`, async ({ page, request }) => {
      const title = uniqueName("dark");
      await createBook(request, { title });
      const [{ id }] = await findBooks(request, title);
      await open(page, id);
      await page.waitForLoadState("networkidle");
      await expect(page.locator("main")).not.toBeEmpty();
      expect(await background(page)).toBe(DARK);
      expect(await unreadable(page)).toEqual([]);
    });
  }

  test("a list is readable, with its filters, menus, dialogs and errors", async ({ page, request }) => {
    const title = uniqueName("dark");
    await createBook(request, { title });
    await page.goto(`/admin/books/list?sort=title&search=${title}&price[gte]=1`);
    await expect(bookRows(page)).toHaveCount(1);
    await page.getByText("Filters", { exact: true }).click();
    expect(await unreadable(page)).toEqual([]);

    for (const [opener, opened] of [
      ["Columns", "menu"],
      ["Theme", "menu"],
      ["Import CSV", "dialog"],
      ["Edit", "dialog"],
      ["Delete", "alertdialog"],
    ] as const) {
      await page.getByRole("button", { name: opener, exact: true }).first().click();
      await expect(page.getByRole(opened)).toBeVisible();
      expect(await unreadable(page), opener).toEqual([]);
      await page.keyboard.press("Escape");
      await expect(page.getByRole(opened)).toHaveCount(0);
    }

    await page.getByRole("button", { name: "Import CSV" }).click();
    await page
      .getByLabel("CSV file")
      .setInputFiles({ name: "books.csv", mimeType: "text/csv", buffer: Buffer.from("title,price\nx,cheap\n") });
    await page.getByRole("button", { name: "Import", exact: true }).click();
    await expect(page.getByRole("alert")).toBeVisible();
    expect(await unreadable(page)).toEqual([]);
    await page.keyboard.press("Escape");

    await page.route(/\/api\/books/, (route) => route.fulfill({ status: 503, json: { message: "It isn't there" } }));
    await page.getByRole("button", { name: "Price", exact: true }).click();
    await expect(page.getByText("It isn't there")).toBeVisible();
    expect(await unreadable(page)).toEqual([]);
  });
});

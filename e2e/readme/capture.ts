// Takes the README's pictures of the built admin panel, with the shop in shop/, and writes them to docs/images.
// Run it when the panel changes: `pnpm build`, then `pnpm --filter @adminx/e2e screenshots`.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { type Browser, type Page, chromium } from "@playwright/test";

import { hero, screen } from "./frames.ts";
import { callTool, port, withShop } from "./shop.ts";

const images = fileURLToPath(new URL("../../docs/images/", import.meta.url));
const definition = readFileSync(new URL("shop/entities/products.json", import.meta.url), "utf8");

/** The address in the pictures: AdminX's default port, which may be in use here. */
const address = "http://localhost:8080";

type Size = { width: number; height: number };

const open = async (browser: Browser, viewport: Size) => {
  const page = await browser.newPage({ viewport, deviceScaleFactor: 2, locale: "en-US", timezoneId: "UTC" });
  page.setDefaultTimeout(8000);
  return page;
};

/** Draws some HTML, and saves it as a WebP image with a transparent background. */
const draw = async (browser: Browser, name: string, size: Size, html: string) => {
  const page = await open(browser, size);
  await page.setContent(html, { waitUntil: "load" });
  const png = (await page.screenshot({ omitBackground: true })).toString("base64");
  // Chromium has a WebP encoder, so this needs no other image tools.
  const webp = await page.evaluate(async (data) => {
    const image = new Image();
    image.src = `data:image/png;base64,${data}`;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    canvas.getContext("2d")?.drawImage(image, 0, 0);
    return canvas.toDataURL("image/webp", 0.9).split(",")[1];
  }, png);
  await page.close();
  const content = Buffer.from(webp, "base64");
  writeFileSync(`${images}${name}.webp`, content);
  console.log(`docs/images/${name}.webp, ${Math.round(content.length / 1024)} kB`);
};

/** Waits until a list shows what was asked for: it fades and keeps the old rows in the meantime. */
const settled = async (page: Page) => {
  await page.waitForLoadState("networkidle");
  await page.locator('[aria-busy="false"] table').waitFor();
};

const hideSidebar = (page: Page) => page.getByRole("button", { name: "Toggle Sidebar" }).click();

/** Opens a list without the columns that take the most room, sorted by one of the others, highest first. */
const openList = async (page: Page, table: string, { hide, sort }: { hide: string[]; sort: string }) => {
  await page.goto(`${address}/admin/${table}/list`);
  await settled(page);
  for (const column of hide) {
    await page.getByRole("button", { name: "Columns" }).click();
    await page.getByRole("menuitemcheckbox", { name: column, exact: true }).click();
  }
  for (let clicks = 0; clicks < 2; clicks++) {
    await page.getByRole("button", { name: sort }).click();
    await settled(page);
  }
};

const openProducts = (page: Page) =>
  openList(page, "products", { hide: ["id", "tags", "created_at", "updated_at"], sort: "Released on" });

const openOrders = (page: Page) =>
  openList(page, "orders", { hide: ["id", "created_at", "updated_at"], sort: "Placed on" });

const WIDE = { width: 1280, height: 800 };
const NARROW = { width: 920, height: 575 };
/** For forms, so that the tags fit. */
const TALL = { width: 1040, height: 650 };

const pictures: Array<{ name: string; size: Size; dark?: boolean; prepare: (page: Page) => Promise<unknown> }> = [
  { name: "dashboard", size: WIDE, prepare: (page) => page.goto(`${address}/admin/`) },
  {
    name: "list",
    size: WIDE,
    prepare: async (page) => {
      await openOrders(page);
      await page.getByRole("searchbox").fill("shipped");
      // The search starts once the typing stops, and then shows how many orders it found.
      await page.waitForResponse((response) => response.url().includes("search=shipped"));
      await settled(page);
    },
  },
  { name: "dark", size: { width: 1280, height: 640 }, dark: true, prepare: openProducts },
  {
    name: "record",
    size: TALL,
    prepare: async (page) => {
      await openOrders(page);
      await hideSidebar(page);
      await page
        .getByRole("row", { name: /ORD-1044/ })
        .getByRole("link", { name: "View" })
        .click();
      await page.getByRole("heading", { name: "ORD-1044" }).waitFor();
    },
  },
  {
    name: "delete",
    size: TALL,
    prepare: async (page) => {
      await openList(page, "customers", { hide: ["id", "created_at", "updated_at"], sort: "Name" });
      await hideSidebar(page);
      await page
        .getByRole("row", { name: /Maya Chen/ })
        .getByRole("button", { name: "Delete" })
        .click();
      await page.getByRole("alertdialog").waitFor();
    },
  },
  {
    name: "form",
    size: TALL,
    prepare: async (page) => {
      await page.goto(`${address}/admin/products/create`);
      await page.getByLabel("Name").fill("Arc lamp");
      await page.getByLabel("Price").fill("-20");
      await page.getByRole("button", { name: "Save" }).click();
      await page.getByText("Price must be at least 0").waitFor();
      await page.evaluate(() => window.scrollTo(0, 0));
    },
  },
  {
    name: "edit",
    size: TALL,
    prepare: async (page) => {
      await openOrders(page);
      await hideSidebar(page);
      const row = page.getByRole("row", { name: /ORD-1044/ });
      await row.getByRole("button", { name: "Edit" }).click();
      // With a key, because a click waits for the dialog to stop moving, and may scroll it.
      await page.getByRole("dialog").getByRole("combobox", { name: "Customer" }).press("Enter");
      await page.getByRole("option").first().waitFor();
    },
  },
  {
    name: "import",
    size: TALL,
    prepare: async (page) => {
      await openProducts(page);
      await hideSidebar(page);
      await page.getByRole("button", { name: "Import CSV" }).click();
      const rows = ["name,price,category,in_stock", "Wall lamp,cheap,lighting,yes", "Corner sofa,-5,sofas,no"];
      await page
        .getByLabel("CSV file")
        .setInputFiles({ name: "new-products.csv", mimeType: "text/csv", buffer: Buffer.from(rows.join("\n")) });
      await page.getByRole("button", { name: "Import", exact: true }).click();
      await page.getByRole("alert").getByText("Price must be at least 0").waitFor();
    },
  },
  {
    name: "definitions",
    size: WIDE,
    prepare: async (page) => {
      await page.goto(`${address}/admin/entities`);
      await hideSidebar(page);
      await page.getByRole("tab", { name: "Order" }).click();
      await page.getByRole("tab", { name: "Order" }).blur();
      // Down to its relations, below the fields.
      await page
        .getByText("Definition code", { exact: true })
        .evaluate((element) => element.scrollIntoView({ block: "end" }));
    },
  },
  {
    name: "designer",
    size: NARROW,
    prepare: async (page) => {
      await page.goto(`${address}/admin/designer`);
      await hideSidebar(page);
      await page.getByLabel("Entity Key").fill("suppliers");
      await page.getByLabel("Table Name").fill("suppliers");
      await page.getByLabel("Singular Name").fill("Supplier");
      await page.getByLabel("Plural Name").fill("Suppliers");
      await page.getByRole("tab", { name: "Fields" }).click();
      await page.getByRole("button", { name: "Add Field" }).click();
      await page.getByLabel("Field Key").fill("name");
      await page.getByLabel("Column Name").fill("name");
      await page.getByLabel("Input Label").fill("Name");
      await page.getByRole("button", { name: "Show Preview" }).click();
      await page.getByRole("tab", { name: "Preview" }).click();
    },
  },
  {
    name: "connect",
    size: NARROW,
    prepare: async (page) => {
      await page.goto(`${address}/admin/connect`);
      await hideSidebar(page);
    },
  },
  {
    name: "api-docs",
    size: NARROW,
    prepare: async (page) => {
      await page.goto(`${address}/api-docs/`);
      const products = page.locator(".opblock-tag-section", { hasText: "Products" });
      await products.locator(".opblock-post").getByRole("button").first().click();
      await products.scrollIntoViewIfNeeded();
      await products.evaluate((element) => window.scrollTo(0, element.getBoundingClientRect().top + window.scrollY));
    },
  },
];

mkdirSync(images, { recursive: true });
await withShop(async () => {
  const browser = await chromium.launch({ args: [`--host-resolver-rules=MAP localhost:8080 localhost:${port}`] });
  const shoot = async (size: Size, prepare: (page: Page) => Promise<unknown>, dark = false) => {
    const page = await open(browser, size);
    if (dark) await page.emulateMedia({ colorScheme: "dark" });
    await prepare(page);
    await page.waitForLoadState("networkidle");
    const png = await page.screenshot({ animations: "disabled", caret: "hide" });
    await page.close();
    return `data:image/png;base64,${png.toString("base64")}`;
  };
  try {
    const call = {
      name: "orders_aggregate",
      args: { groupBy: [{ column: "placed_on", interval: "month" }], sum: ["total"] },
    };
    const [panel, result] = await Promise.all([
      shoot({ width: 1290, height: 806 }, openProducts),
      callTool(call.name, call.args),
    ]);
    await draw(browser, "hero", { width: 1600, height: 1000 }, hero({ panel, definition, call, result }));
    await Promise.all(
      pictures.map(async ({ name, size, dark, prepare }) =>
        draw(browser, name, size, screen(await shoot(size, prepare, dark))),
      ),
    );
  } finally {
    await browser.close();
  }
});

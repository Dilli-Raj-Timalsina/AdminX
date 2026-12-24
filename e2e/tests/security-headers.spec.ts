import { type Page, expect, test } from "@playwright/test";

import { bookRows, createBook, searchBooks, uniqueName } from "./books";

/** Collects the Content Security Policy violations the page reports, from the browser's own events. */
const recordViolations = async (page: Page) => {
  const violations: string[] = [];
  await page.exposeFunction("reportViolation", (violation: string) => violations.push(violation));
  await page.addInitScript(() => {
    document.addEventListener("securitypolicyviolation", (event) => {
      const report = (window as unknown as { reportViolation: (violation: string) => void }).reportViolation;
      report(`${event.violatedDirective} blocked ${event.blockedURI || "inline code"} on ${location.pathname}`);
    });
  });
  // Chrome also logs each refusal, eval included, to the console.
  page.on("console", (message) => {
    if (/Content Security Policy/i.test(message.text())) violations.push(message.text());
  });
  return violations;
};

test("every admin page is served with the security headers", async ({ page }) => {
  for (const path of ["/admin/", "/admin/books/list", "/admin/books/create", "/admin/entities"]) {
    const response = await page.goto(path);
    expect(response?.headers()).toMatchObject({
      "content-security-policy": expect.stringContaining("script-src 'self';"),
      "x-content-type-options": "nosniff",
      "x-frame-options": "DENY",
      "referrer-policy": "same-origin",
    });
  }
});

test("every admin page works under the Content Security Policy", async ({ page, request }) => {
  const violations = await recordViolations(page);
  const title = uniqueName("csp");
  await createBook(request, { title });

  for (const path of ["/admin/", "/admin/entities", "/admin/designer", "/admin/connect"]) {
    await page.goto(path);
    await expect(page.getByRole("heading").first()).toBeVisible();
  }

  // Radix injects <style> elements for its select menus, popovers and dialogs, and sonner for its toasts.
  await page.goto("/admin/books/create");
  for (const name of ["Genre", "Author"]) {
    await page.getByRole("combobox", { name }).click();
    await expect(page.getByRole("listbox")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("listbox")).toHaveCount(0);
  }

  await searchBooks(page, title);
  await page.getByRole("button", { name: "Columns" }).click();
  await expect(page.getByRole("menu")).toBeVisible();
  await page.keyboard.press("Escape");
  await bookRows(page).first().getByRole("button", { name: "Edit" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await bookRows(page).first().getByRole("button", { name: "Delete" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Delete" }).click();
  await expect(page.getByText("Record deleted successfully")).toBeVisible();

  expect(violations).toEqual([]);
});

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

  // The theme is set by a script of its own in the page's head.
  await page.getByRole("button", { name: "Theme" }).click();
  await page.getByRole("menuitemradio", { name: "Dark" }).click();
  await searchBooks(page, title);
  await expect(page.locator("html")).toHaveClass("dark");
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

test("the API docs work under their Content Security Policy", async ({ page, request }) => {
  const violations = await recordViolations(page);
  const title = uniqueName("csp-docs");
  await createBook(request, { title });

  const response = await page.goto("/api-docs/");
  const policy = response?.headers()["content-security-policy"];
  expect(policy).toContain("script-src 'self';");
  expect(policy).toContain("frame-ancestors 'none';");

  // Expand an operation, and send a request with Try it out.
  const list = page.locator('[id$="-books_list"]');
  await list.locator(".opblock-summary-control").click();
  await list.getByRole("button", { name: "Try it out" }).click();
  await list
    .getByRole("row", { name: /^search/ })
    .getByRole("textbox")
    .fill(title);
  await list.getByRole("button", { name: "Execute" }).click();
  const answer = list.locator(".live-responses-table");
  await expect(answer.locator(".response-col_status").last()).toContainText("200");
  await expect(answer).toContainText(title);
  expect(violations).toEqual([]);

  // The policy is enforced, and a violation would have been recorded.
  await page.evaluate(() => {
    const script = document.createElement("script");
    script.textContent = "document.title = 'inline script ran'";
    document.body.append(script);
  });
  await expect.poll(() => violations.length).toBeGreaterThan(0);
  await expect(page).not.toHaveTitle("inline script ran");
});

import type { Locator, Page } from "@playwright/test";

export class BookCreatePage {
  constructor(private readonly page: Page) {}

  async goto() {
    await this.page.goto("/admin/books/create");
  }

  async fillTitle(title: string) {
    await this.page.getByLabel("Title").fill(title);
  }

  async fillIsbn(isbn: string) {
    await this.page.getByLabel("ISBN").fill(isbn);
  }

  async selectGenre(genre: string) {
    await this.page.getByLabel("Genre").click();
    await this.page.getByRole("option", { name: genre, exact: true }).click();
  }

  async selectFormat(format: string) {
    await this.page.getByRole("group", { name: "Formats" }).getByLabel(format).click();
  }

  /** Finds a user by name in the record picker, and chooses it. */
  async chooseAuthor(name: string) {
    await this.page.getByRole("combobox", { name: "Author" }).click();
    await this.page.getByRole("combobox", { name: "Search users" }).fill(name);
    await this.page.getByRole("option", { name }).click();
  }

  async fillPrice(price: string) {
    await this.page.getByLabel("Price").fill(price);
  }

  async save() {
    await this.page.getByRole("button", { name: "Save" }).click();
  }

  get errorToast(): Locator {
    return this.page.locator("[data-sonner-toast][data-type='error']");
  }
}

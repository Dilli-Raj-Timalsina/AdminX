import type { Locator, Page } from "@playwright/test";

export class EntityViewerPage {
  constructor(private readonly page: Page) {}

  async goto() {
    await this.page.goto("/admin/entities");
  }

  get heading(): Locator {
    return this.page.getByRole("heading", { name: "Entity Definitions" });
  }

  async selectEntity(name: string) {
    await this.page.getByRole("tab", { name }).click();
  }

  apiPath(path: string): Locator {
    return this.page.getByRole("tabpanel").getByText(path);
  }

  field(name: string): Locator {
    return this.page.getByRole("tabpanel").getByRole("cell", { name, exact: true });
  }
}

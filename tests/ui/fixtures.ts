import { test as base } from "@playwright/test";

export { expect } from "@playwright/test";

export const test = base.extend<{ smallVault: boolean }>({
  smallVault: [true, { option: true }],
  page: async ({ page, smallVault }, use) => {
    if (smallVault) await page.addInitScript(() => sessionStorage.setItem("mdpass:demo-size", "small"));
    await use(page);
  },
});

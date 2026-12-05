import { expect, test } from "@playwright/test";

test.setTimeout(180_000);

for (const width of [375, 1280]) {
  test(`áreas y cuenta unificada a ${width}px`, async ({ page, request }, testInfo) => {
    await request.post("http://127.0.0.1:54329/test/reset");
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/login");
    await page.getByLabel("Email").fill("logistica@trazflow.test");
    await page.getByLabel("Contraseña").fill("test1234");
    await page.getByRole("button", { name: "Ingresar", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Centro de control" })).toBeVisible({ timeout: 60_000 });
    if (width < 1024) await page.getByRole("button", { name: "Menú", exact: true }).click();
    const mainNav = page.getByRole("navigation", { name: "Navegación principal" });
    await expect(mainNav.getByRole("link")).toHaveCount(5);
    await page.screenshot({ path: testInfo.outputPath(`drawer-${width}.png`) });
    await mainNav.getByRole("link", { name: /^Inventario/ }).click();
    const inventory = page.getByRole("navigation", { name: "Secciones de inventario" });
    await expect(inventory.getByRole("link")).toHaveCount(5);
    await inventory.getByRole("link", { name: "Lotes", exact: true }).click();
    await expect(page).toHaveURL(/\/dashboard\/lots$/);
    await expect(inventory.getByRole("link", { name: "Lotes", exact: true })).toHaveAttribute("aria-current", "page");
    await page.goBack();
    await expect(inventory.getByRole("link", { name: "Stock", exact: true })).toHaveAttribute("aria-current", "page");
    if (width < 1024) await page.getByRole("button", { name: "Menú", exact: true }).click();
    await page.getByRole("link", { name: "Mi cuenta", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Plan y pagos", exact: true })).toBeVisible();
    const account = page.getByRole("navigation", { name: "Secciones de mi cuenta" });
    await account.getByRole("link", { name: "Seguridad personal" }).click();
    await expect(page.getByRole("heading", { name: "Seguridad personal", exact: true })).toBeVisible();
    await expect(account.getByRole("link", { name: "Seguridad personal" })).toHaveAttribute("aria-current", "page");
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.screenshot({ path: testInfo.outputPath(`account-security-${width}.png`), fullPage: true });
    if (width < 1024) {
      await page.setViewportSize({ width: 667, height: 375 });
      await page.getByRole("button", { name: "Menú", exact: true }).click();
      await page.getByRole("link", { name: "Mi cuenta", exact: true }).scrollIntoViewIfNeeded();
      await expect(page.getByRole("link", { name: "Mi cuenta", exact: true })).toBeInViewport();
      await page.keyboard.press("Escape");
      await expect(page.getByRole("button", { name: "Menú", exact: true })).toBeFocused();
    }
  });
}

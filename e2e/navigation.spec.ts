import { expect, test } from "@playwright/test";

test("timeframes, navigation and saved theme survive client transitions", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });

  await page.goto("/");
  const timeframes = page.getByRole("navigation", { name: "Board timeframe" });
  await timeframes.getByRole("link", { name: "Yesterday", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Yesterday");
  await timeframes.getByRole("link", { name: "This week", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("This week");
  await timeframes.getByRole("link", { name: "Progress", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Progress");
  await page.goBack();
  await expect(timeframes.getByRole("link", { name: "This week", exact: true })).toHaveAttribute("aria-current", "page");

  await page.getByRole("switch", { name: "Dark theme" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  const navigation = page.getByRole("navigation", { name: "Main navigation" });
  await navigation.getByRole("link", { name: "How it works", exact: true }).click();
  await expect(page).toHaveURL(/\/about$/);
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await page.reload();
  await expect(page.getByRole("switch", { name: "Light theme" })).toBeChecked();
  await page.getByRole("switch", { name: "Light theme" }).click();
  await expect(page.locator("html")).not.toHaveAttribute("data-theme", "light");
  expect(errors).toEqual([]);
});

for (const path of ["/hall", "/championship"]) {
  test(`retired ${path} links redirect to Progress`, async ({ request }) => {
    const response = await request.get(path, { maxRedirects: 0 });
    expect(response.status()).toBe(301);
    const target = new URL(response.headers().location, response.url());
    expect(target.pathname).toBe("/");
    expect(target.searchParams.get("view")).toBe("progress");
  });
}

test("Progress shows Fitness only, and no page mentions a body-age board or birthdays", async ({ page }) => {
  await page.goto("/?view=progress");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Progress");
  await expect(page.getByText("Your engine and heart", { exact: false })).toBeVisible();
  for (const path of ["/?view=progress", "/about", "/privacy", "/apple?invite=demo123"]) {
    await page.goto(path);
    await expect(page.locator("h1").first()).toBeVisible();
    // /privacy still discloses the birthdays entered before the board went, until they are deleted.
    const banned = path === "/privacy" ? /age defied|body age|years younger/i : /age defied|body age|birthday|years younger/i;
    expect(await page.locator("body").innerText(), path).not.toMatch(banned);
  }
});

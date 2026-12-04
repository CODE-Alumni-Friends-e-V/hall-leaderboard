import { expect, test } from "@playwright/test";

/**
 * Other people's last names never leave the server. The demo
 * members have full names (lib/demo.ts), so any page that carried more than
 * a first name would show one of these words somewhere in its raw response: the HTML, the
 * React Server Components payload inlined in it, or the RSC stream a client
 * navigation fetches.
 */
const DEMO_SURNAMES = ["Schulz", "Weber", "Hoffmann", "Becker", "Okafor"];
const ROUTES = [
  "/",
  "/?view=yesterday",
  "/?view=week",
  "/?view=progress",
  "/?view=today&all=sleep",
  "/tv",
  ...[0, 1, 2, 3, 4].map((i) => `/members/demo-${i}`),
];

// Whole words, as the pages capitalise them: "Weber" must not match "Webern".
const leaks = (body: string) => DEMO_SURNAMES.filter((surname) => new RegExp(`\\b${surname}\\b`).test(body));

for (const route of ROUTES) {
  test(`${route} carries no last name in its HTML or RSC payload`, async ({ request }) => {
    const html = await request.get(route);
    expect(html.status()).toBe(200);
    expect(leaks(await html.text())).toEqual([]);

    const rsc = await request.get(route, { headers: { RSC: "1" } });
    expect(rsc.status()).toBe(200);
    expect(leaks(await rsc.text())).toEqual([]);
  });
}

test("the first names are there, so the check above is not vacuous", async ({ page }) => {
  await page.goto("/");
  // The two Miras share a first name, so both carry their initial.
  for (const name of ["Mira S.", "Mira B.", "Jonas", "Lea", "Nadia"]) {
    await expect(page.getByText(name, { exact: true }).first()).toBeVisible();
  }
  await expect(page.getByText("Mira", { exact: true })).toHaveCount(0);
});

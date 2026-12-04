import { expect, test } from "@playwright/test";

for (const allowed of [true, false]) {
  test(`WHOOP form redirects ${allowed ? "reach its identity provider" : "block an unlisted host"}`, async ({ page, baseURL }) => {
    const origin = new URL(baseURL!).origin;
    const destination = allowed ? "https://id.whoop.com/" : "https://untrusted.example/";
    const visits: string[] = [];
    const violations: string[] = [];
    page.on("console", (message) => {
      if (message.type() === "error" && message.text().includes("form-action")) {
        violations.push(message.text());
      }
    });

    // Reproduce WHOOP's observed redirect chain without contacting the provider
    // or exchanging credentials. Chromium still enforces the page's real CSP.
    // Playwright's route handler only intercepts the first hop of a redirect;
    // Chromium's Fetch domain lets us stub every hop instead.
    const network = await page.context().newCDPSession(page);
    await network.send("Fetch.enable", { patterns: [{ urlPattern: "*" }] });
    network.on("Fetch.requestPaused", async ({ requestId, request }) => {
      const url = new URL(request.url);
      if (url.origin === origin && url.pathname !== "/api/auth/whoop/login") {
        await network.send("Fetch.continueRequest", { requestId });
        return;
      }
      visits.push(url.origin + url.pathname);
      let location: string | undefined;
      if (url.origin === origin && url.pathname === "/api/auth/whoop/login") {
        location = "https://api.prod.whoop.com/oauth/oauth2/auth";
      } else if (url.href === "https://api.prod.whoop.com/oauth/oauth2/auth") {
        location = "https://api.prod.whoop.com/auth-service/v2/idp/login";
      } else if (url.href === "https://api.prod.whoop.com/auth-service/v2/idp/login") {
        location = destination;
      }
      if (location) {
        await network.send("Fetch.fulfillRequest", {
          requestId,
          responseCode: url.origin === origin ? 307 : 302,
          responseHeaders: [{ name: "Location", value: location }],
        });
      } else if (url.href === destination) {
        await network.send("Fetch.fulfillRequest", {
          requestId,
          responseCode: 200,
          responseHeaders: [{ name: "Content-Type", value: "text/html" }],
          body: Buffer.from("<h1>WHOOP sign in</h1>").toString("base64"),
        });
      } else {
        await network.send("Fetch.failRequest", { requestId, errorReason: "BlockedByClient" });
      }
    });

    const response = await page.goto("/connect?invite=demo123");
    expect(response!.headers()["content-security-policy"]).toContain("form-action");
    await page.getByRole("button", { name: /WHOOP/ }).click();

    if (allowed) {
      await expect(page.getByRole("heading", { name: "WHOOP sign in" })).toBeVisible();
      await expect(page).toHaveURL(destination);
      expect(visits).toEqual([
        `${origin}/api/auth/whoop/login`,
        "https://api.prod.whoop.com/oauth/oauth2/auth",
        "https://api.prod.whoop.com/auth-service/v2/idp/login",
        destination,
      ]);
      expect(violations).toEqual([]);
    } else {
      await expect.poll(() => violations.length).toBeGreaterThan(0);
      await expect(page).toHaveURL(`${origin}/connect?invite=demo123`);
      expect(visits).not.toContain(destination);
    }
  });
}

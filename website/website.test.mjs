import assert from "node:assert/strict";
import { join } from "node:path";
import test from "node:test";
import { chromium } from "playwright-core";

test("Passie works under a subdirectory with no outside requests", async (t) => {
  const browser = await chromium.launch(
    process.env.CHROME_PATH
      ? { executablePath: process.env.CHROME_PATH }
      : { channel: "chrome" },
  );
  t.after(() => browser.close());
  for (const width of [320, 390, 1440]) {
    await t.test(`${width}px`, async (t) => {
      const page = await browser.newPage({
        viewport: { width, height: 844 },
        reducedMotion: "reduce",
      });
      t.after(() => page.close());
      page.setDefaultTimeout(5000);
      const errors = [];
      page.on("pageerror", (err) => errors.push(err.message));
      page.on("requestfailed", (request) => errors.push(request.url()));
      const root = "https://passie.test/site/";
      await page.route("**/*", (route) => {
        const url = route.request().url();
        if (!url.startsWith(root)) return route.abort();
        return route.fulfill({ path: join("dist", url.slice(root.length)) });
      });
      await page.goto(root + "index.html");
      await page.evaluate(() => document.fonts.ready);
      if (process.env.PASSIE_SCREENSHOTS === "1" && width !== 320) {
        await page.screenshot({
          fullPage: true,
          path: `docs/images/website-${width === 390 ? "mobile" : "desktop"}.png`,
        });
      }
      const fits = () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
      assert.ok(await fits());
      assert.ok(await page.evaluate(() => [...document.images].every((img) => img.naturalWidth)));
      const integrations = page.locator(".providers li");
      assert.match(await integrations.first().innerText(), /Proton Pass\s*Manual access/);
      assert.match(await integrations.last().innerText(), /Bitwarden\s*Coming soon/);
      const landing = await page.locator("main").textContent();
      assert.doesNotMatch(landing, /bridge|automatically grant|scheduled revok/i);
      assert.match(landing, /approve or decline/i);
      assert.match(landing, /Never paste a token into chat/);
      assert.match(landing, /Approval alone grants no access/);
      assert.match(landing, /Delete the token in Proton Pass/);
      assert.match(landing, /passie:vault\//);
      assert.match(await page.innerText("#downloads"), /Demo downloads · v0\.1\.0/i);
      for (const link of await page.locator(".downloads a").all()) {
        assert.match(await link.getAttribute("href"), /\/v0\.1\.0\//);
      }
      for (const link of await page.locator('a[href^="#"]').all()) {
        assert.equal(await page.locator(await link.getAttribute("href")).count(), 1);
      }
      for (const choice of ["approve", "decline"]) {
        await page.click("#" + choice);
        assert.equal(await page.innerText("#outcome"), `Demo ${choice}d`);
        await page.click("#reset");
      }
      await page.locator("summary").first().click();
      assert.ok(await page.locator("details[open] p").isVisible());
      await page.getByRole("link", { name: "Try the demo" }).click();
      await page.click("#simulate");
      await page.click("#deny");
      assert.equal(await page.innerText("#result"), "Request denied");
      await page.click("#again");
      await page.click("#launch[href]");
      await page.click("#approve");
      assert.ok(await fits());
      await page.fill("#handoff", "invalid demo reply");
      await page.click("#verify");
      await page.waitForSelector("#notice:has-text('Invalid')");
      await page.click("#transfer");
      await page.click("#verify");
      await page.waitForSelector("#result:has-text('Reply verified')");
      await page.click('a[href="../index.html"]');
      await page.waitForSelector("#headline");
      assert.deepEqual(errors, []);
    });
  }
});

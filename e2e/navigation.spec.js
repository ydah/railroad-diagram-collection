import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { readFile } from "node:fs/promises";
import { crc32 } from "node:zlib";

test("both catalogs link to MySQL statement diagrams", async ({ page }) => {
  for (const home of ["/", "/ja/"]) {
    await page.goto(home);
    await page.getByRole("link", { name: "MySQL", exact: true }).click();
    await page.locator('.toc-rules a[href="#r-select_stmt"]').click();
    await expect(page.locator("#r-select_stmt .diagram-scroll > svg:not([data-placeholder])")).toBeVisible();
  }
});

test("native rule links preserve browser history", async ({ page }) => {
  await page.goto("/php/8.5/#r-start");
  const link = page.locator("#r-start a.rr-nt").first();
  const target = await link.getAttribute("href");
  await link.click();
  expect(new URL(page.url()).hash).toBe(target);
  await page.goBack();
  expect(new URL(page.url()).hash).toBe("#r-start");
});

test("375px diagrams stay full size inside their scroll region", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 800 });
  await page.goto("/php/8.5/");
  await page.evaluate(() => window.dispatchEvent(new Event("beforeprint")));
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(375);
  const widest = await page.locator(".diagram-scroll > svg").evaluateAll((elements) => Math.max(...elements.map((svg) => svg.getBoundingClientRect().width)));
  expect(widest).toBeGreaterThan(1000);
  await page.selectOption("#width", "fit");
  const widths = await page.locator(".diagram-scroll > svg").evaluateAll((elements) => elements.map((svg) => svg.getBoundingClientRect().width));
  expect(Math.max(...widths)).toBeLessThan(375);
});

test("filter, lazy token search, locale and version switches", async ({ page }) => {
  await page.goto("/php/8.5/");
  await page.locator(".toc-filter").fill("attributedtop");
  await expect(page.locator(".toc-rules li:visible")).toHaveCount(1);
  await page.locator("#search").fill("abstract");
  await expect(page.locator("#search-results")).toBeVisible();
  await page.locator("#search").press("ArrowDown");
  await page.locator("#search").press("Enter");
  await expect(page).toHaveURL(/\/php\/8\.5\//);
  await page.goto("/php/8.5/#r-start");
  await page.locator('.version-nav a').filter({ hasText: /^8\.4$/ }).click();
  await expect(page).toHaveURL(/\/php\/8\.4\/#r-start$/);
  await page.locator('a[lang="ja"]').click();
  await expect(page).toHaveURL(/\/ja\/php\/8\.4\/#r-start$/);
});

test("theme persists and raw-mode hash is preserved", async ({ page }) => {
  await page.goto("/ruby/4.0/#r-program");
  await page.selectOption("#theme", "dark");
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.locator('.view-options a').filter({ hasText: "Original grammar" }).click();
  await expect(page).toHaveURL(/\/raw\/#r-program$/);
});

test("legacy URL redirects keep fragments", async ({ page }) => {
  await page.goto("/ruby.html#r-program");
  await expect(page).toHaveURL(/\/ruby\/#r-program$/);
});

test("no scripts required for rule navigation and internal deep links", async ({ browser }) => {
  const context = await browser.newContext({ javaScriptEnabled: false });
  const page = await context.newPage();
  await page.goto("http://127.0.0.1:4173/ruby/4.0/#r-~24accept");
  expect(await page.locator("section.rule noscript svg:not([data-placeholder])").count()).toBe(await page.locator("section.rule").count());
  await expect(page.locator("svg[data-placeholder]:visible")).toHaveCount(0);
  await expect(page.locator('#r-\\~24accept')).toBeVisible();
  await page.locator('#r-program a.rr-nt').first().click();
  expect(new URL(page.url()).hash).not.toBe("#r-~24accept");
  await context.close();
});

test("large grammars render nearby diagrams, deep links and all diagrams for printing", async ({ page }) => {
  await page.goto("/postgresql/18/");
  await expect(page.locator("section.rule > noscript").first()).toBeHidden();
  await expect(page.locator(".diagram-scroll > svg:not([data-placeholder])").first()).toBeVisible();
  expect(await page.locator(".diagram-scroll > svg:not([data-placeholder])").count()).toBeLessThan(20);
  const link = page.locator('.toc-rules li[data-kind="normal"] a').last();
  const target = await link.getAttribute("href");
  await link.click();
  await expect(page.locator(`${target} .diagram-scroll > svg`)).not.toHaveAttribute("data-placeholder");
  await page.evaluate(() => window.dispatchEvent(new Event("beforeprint")));
  await expect(page.locator("svg[data-placeholder]")).toHaveCount(0);
  expect(await page.locator("section.rule .diagram-scroll > svg").count()).toBe(await page.locator("section.rule").count());
});

test("diagram pixels match stored visual baselines in light and dark themes", async ({ page, context }) => {
  await page.goto("/");
  const cssPath = await page.locator('link[rel="stylesheet"]').getAttribute("href");
  const css = await (await page.request.get(cssPath)).text();
  const diagrams = await page.locator(".legend svg").evaluateAll((elements) => elements.map((element) => element.outerHTML));
  await page.goto("/ruby/4.0/");
  await page.evaluate(() => window.dispatchEvent(new Event("beforeprint")));
  for (const name of ["program", "defn_head"]) diagrams.push(await page.locator(`#r-${name} svg`).evaluate((element) => element.outerHTML));
  const actual = await context.newPage();
  const baseline = await context.newPage();
  await actual.setContent(`<!DOCTYPE html><html><head><style>${css}</style></head><body>${diagrams.join("")}</body></html>`);
  await baseline.setContent(await readFile("test/fixtures/visual/diagrams.html", "utf8"));
  for (const theme of ["light", "dark"]) {
    for (const target of [actual, baseline]) await target.locator("html").evaluate((element, value) => { element.dataset.theme = value; }, theme);
    for (let index = 0; index < diagrams.length; index++) {
      const expected = await baseline.locator("svg").nth(index).screenshot();
      expect(await actual.locator("svg").nth(index).screenshot()).toEqual(expected);
    }
  }
  await actual.close();
  await baseline.close();
});

test("preview, shortcuts and standalone image exports work under the content policy", async ({ page }) => {
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/ruby/4.0/#r-program");
  const link = page.locator("#r-program a.rr-nt").first();
  await link.focus();
  await expect(page.locator(".rule-preview")).toBeVisible();
  await link.press("ArrowRight");
  await page.keyboard.press("Escape");
  await expect(link).toBeFocused();
  await page.keyboard.press("?");
  await expect(page.locator("#shortcut-help")).toBeVisible();
  await page.keyboard.press("Escape");
  for (const format of ["svg", "png"]) {
    const download = page.waitForEvent("download");
    await page.locator(`#r-program [data-action="${format}"]`).click();
    expect((await download).suggestedFilename()).toMatch(new RegExp(`\\.${format}$`));
  }
  expect(errors).toEqual([]);
});

for (const [route, language, version, rule, license] of [
  ["/ja/mysql/8.4/raw/", "mysql", "8.4", "select_stmt", "LICENSE.upstream"],
  ["/php/8.5/", "php", "8.5", "start", "LICENSE.upstream"],
  ["/postgresql/17/", "postgresql", "17", "SelectStmt", "17/LICENSE.upstream"],
  ["/go/", "go", "2026-06", "sourceFile", "LICENSE.upstream"],
  ["/java/2026-07/", "java", "2026-07", "compilationUnit", "LICENSE.upstream"],
  ["/jq/1.7.1/", "jq", "1.7.1", "TopLevel", "1.7.1/LICENSE.upstream"],
  ["/mruby/4.0/", "mruby", "4.0", "program", "LICENSE.upstream"],
  ["/perl/5.44/", "perl", "5.44", "grammar", "LICENSE.upstream"],
  ["/ruby/3.4/", "ruby", "3.4", "program", "LICENSE.upstream"],
]) {
  test(`downloaded images carry the upstream source and license at ${route}`, async ({ page }) => {
    await page.goto(`${route}#r-${rule}`);
    const ir = JSON.parse(await readFile(`data/${language}/${version}.json`, "utf8"));
    const source = `${ir.source.repo.replace(/\.git$/, "")}/blob/${ir.source.commit}/${ir.source.path}`;
    for (const format of ["svg", "png"]) {
      const pending = page.waitForEvent("download");
      await page.locator(`#r-${rule} [data-action="${format}"]`).click();
      const download = await pending;
      expect(download.suggestedFilename()).toBe(`r-${rule}.${format}`);
      const file = await readFile(await download.path());
      let notice;
      if (format === "svg") {
        notice = await page.evaluate((xml) =>
          new DOMParser().parseFromString(xml, "image/svg+xml").querySelector("svg > metadata")?.textContent,
          file.toString("utf8"));
      } else {
        for (let offset = 8; offset < file.length; ) {
          const length = file.readUInt32BE(offset);
          const type = file.toString("ascii", offset + 4, offset + 8);
          const end = offset + 8 + length;
          if (type === "iTXt" && file.toString("ascii", offset + 8, offset + 17) === "Copyright") {
            expect(file.readUInt32BE(end)).toBe(crc32(file.subarray(offset + 4, end)));
            expect(file.subarray(offset + 17, offset + 22)).toEqual(Buffer.alloc(5));
            notice = file.toString("utf8", offset + 22, end);
          }
          offset = end + 4;
        }
      }
      expect(notice).toContain(source);
      expect(notice).toContain(await readFile(`grammars/${language}/${license}`, "utf8"));
    }
  });
}

test("preview server honors gzip negotiation", async ({ request }) => {
  expect((await request.get("/", { headers: { "Accept-Encoding": "gzip" } })).headers()["content-encoding"]).toBe("gzip");
  expect((await request.get("/", { headers: { "Accept-Encoding": "gzip;q=0" } })).headers()["content-encoding"]).toBeUndefined();
});

for (const path of ["/", "/ruby/4.0/", "/php/8.5/", "/perl/5.44/", "/java/2026-09/", "/go/2026-06/", "/jq/1.8.2/", "/postgresql/18/", "/mysql/8.4/", "/mruby/4.0/", "/php/diff/8.4...8.5/"]) {
  test(`axe and local-only requests: ${path}`, async ({ page }) => {
    test.setTimeout(600_000);
    const external = [];
    page.on("request", (request) => { if (new URL(request.url()).origin !== "http://127.0.0.1:4173") external.push(request.url()); });
    await page.goto(path);
    const results = await new AxeBuilder({ page }).analyze();
    expect(results.violations.map(({ id, nodes }) => ({ id, nodes: nodes.map((node) => node.target) }))).toEqual([]);
    // Keep every rule, but audit bounded DOM groups to avoid axe's quadratic full-grammar scans.
    const rules = await page.evaluate(() => {
      window.dispatchEvent(new Event("beforeprint"));
      document.documentElement.dataset.internal = "show";
      window.auditRules = [...document.querySelectorAll("section.rule")];
      for (const rule of window.auditRules) rule.remove();
      return window.auditRules.map((rule) => rule.id);
    });
    for (let start = 0; start < rules.length; start += 50) {
      await page.evaluate((start) => {
        for (const rule of document.querySelectorAll("section.rule")) rule.remove();
        for (const rule of window.auditRules.slice(start, start + 50)) {
          rule.style.contentVisibility = "visible";
          document.querySelector("main").append(rule);
        }
      }, start);
      const audit = new AxeBuilder({ page });
      for (const id of rules.slice(start, start + 50)) audit.include(`[id="${id}"]`);
      const diagrams = await audit.analyze();
      expect(diagrams.violations.map(({ id, nodes }) => ({ id, nodes: nodes.map((node) => node.target) }))).toEqual([]);
    }
    expect(external).toEqual([]);
  });
}

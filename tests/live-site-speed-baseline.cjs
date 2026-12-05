const { chromium } = require("playwright");

(async () => {
  const browser = await chromium.launch({ headless: true });
  const pages = [
    ["Ana sayfa", "https://guvenilirparcaci.com/"],
    ["İlan arama", "https://guvenilirparcaci.com/marketplace/"]
  ];
  for (const [label, url] of pages) {
    const page = await browser.newPage();
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    const started = Date.now();
    let response;
    try {
      response = await page.goto(url, { waitUntil: "domcontentloaded", timeout: 60000 });
      await page.waitForTimeout(8000);
      const metrics = await page.evaluate(() => {
        const nav = performance.getEntriesByType("navigation")[0];
        const paints = Object.fromEntries(performance.getEntriesByType("paint").map(x => [x.name, Math.round(x.startTime)]));
        const resources = performance.getEntriesByType("resource");
        let lcp = null;
        try {
          const entries = performance.getEntriesByType("largest-contentful-paint");
          if (entries.length) lcp = Math.round(entries[entries.length - 1].startTime);
        } catch {}
        return {
          domContentLoadedMs: Math.round(nav.domContentLoadedEventEnd),
          loadEventMs: Math.round(nav.loadEventEnd),
          responseStartMs: Math.round(nav.responseStart),
          fcpMs: paints["first-contentful-paint"] ?? null,
          lcpMs: lcp,
          resourceCount: resources.length,
          transferBytes: resources.reduce((sum, r) => sum + (r.transferSize || 0), 0),
          listingCards: document.querySelectorAll(".item").length
        };
      });
      console.log(JSON.stringify({ page: label, url, httpStatus: response.status(), elapsedMs: Date.now()-started, ...metrics, pageErrors: errors }, null, 2));
    } catch (e) {
      console.log(JSON.stringify({ page: label, url, error: e.message, pageErrors: errors }, null, 2));
    }
    await page.close();
  }
  await browser.close();
})();

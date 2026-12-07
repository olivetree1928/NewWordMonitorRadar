/**
 * Delete conflicting apex A records for trendmonitor.blog via Cloudflare dashboard session (CDP).
 * Requires Edge started with: msedge --remote-debugging-port=9222
 */
import { chromium } from "playwright";

const ZONE = "819f21d73d374300f395a24a82bef927";
const ACCOUNT = "8a2cf1126c51259e70f6c701293ae723";
const DOMAIN = "trendmonitor.blog";
const DNS_URL = `https://dash.cloudflare.com/${ACCOUNT}/${DOMAIN}/dns/records`;

async function main() {
  const browser = await chromium.connectOverCDP("http://127.0.0.1:9222");
  const context = browser.contexts()[0] || (await browser.newContext());
  let page = context.pages().find((p) => p.url().includes("trendmonitor.blog"));
  if (!page) {
    page = await context.newPage();
    await page.goto(DNS_URL, { waitUntil: "domcontentloaded", timeout: 60000 });
  } else {
    await page.bringToFront();
    await page.goto(DNS_URL, { waitUntil: "domcontentloaded", timeout: 60000 });
  }
  await page.waitForTimeout(3000);

  const result = await page.evaluate(async ({ zone, domain }) => {
    const listRes = await fetch(
      `https://dash.cloudflare.com/api/v4/zones/${zone}/dns_records?type=A&name=${domain}&per_page=100`,
      { credentials: "include" }
    );
    const listJson = await listRes.json();
    if (!listJson.success) {
      return { ok: false, step: "list", listJson };
    }
    const records = listJson.result || [];
    const deleted = [];
    const errors = [];
    for (const rec of records) {
      const delRes = await fetch(
        `https://dash.cloudflare.com/api/v4/zones/${zone}/dns_records/${rec.id}`,
        { method: "DELETE", credentials: "include" }
      );
      const delJson = await delRes.json();
      if (delJson.success) deleted.push({ id: rec.id, content: rec.content });
      else errors.push({ id: rec.id, content: rec.content, delJson });
    }
    return { ok: errors.length === 0, deleted, errors, count: records.length };
  }, { zone: ZONE, domain: DOMAIN });

  console.log(JSON.stringify(result, null, 2));
  await browser.close().catch(() => {});
  process.exit(result.ok ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

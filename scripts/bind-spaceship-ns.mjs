/**
 * Fill Spaceship custom NS for trendmonitor.blog → Cloudflare.
 * Uses a copy of the Edge profile so the live Edge window can stay open.
 */
import { chromium } from "playwright";
import fs from "fs";
import path from "path";
import os from "os";
import { execSync } from "child_process";

const DOMAIN = "trendmonitor.blog";
const NS1 = "chloe.ns.cloudflare.com";
const NS2 = "tosana.ns.cloudflare.com";
const URL = `https://www.spaceship.com/application/advanced-dns-application/manage/${DOMAIN}/`;

const edgeUserData = path.join(
  process.env.LOCALAPPDATA || "",
  "Microsoft",
  "Edge",
  "User Data"
);
const profileName = "Default";
const tmpProfile = path.join(os.tmpdir(), "edge-spaceship-bind-profile");

function copyProfileLite() {
  fs.rmSync(tmpProfile, { recursive: true, force: true });
  fs.mkdirSync(tmpProfile, { recursive: true });
  // Local State + profile cookies/login
  for (const name of ["Local State", "First Run"]) {
    const src = path.join(edgeUserData, name);
    if (fs.existsSync(src)) fs.copyFileSync(src, path.join(tmpProfile, name));
  }
  const srcProfile = path.join(edgeUserData, profileName);
  const dstProfile = path.join(tmpProfile, profileName);
  fs.mkdirSync(dstProfile, { recursive: true });
  const keepFiles = [
    "Cookies",
    "Cookies-journal",
    "Login Data",
    "Login Data-journal",
    "Preferences",
    "Secure Preferences",
    "Web Data",
    "Web Data-journal",
  ];
  for (const name of keepFiles) {
    const src = path.join(srcProfile, name);
    const dst = path.join(dstProfile, name);
    if (!fs.existsSync(src) || fs.statSync(src).isDirectory()) continue;
    try {
      fs.copyFileSync(src, dst);
    } catch (e) {
      console.warn("skip", name, e.message);
    }
  }
  // Cookies often live under Network/ on newer Edge
  const netCookies = path.join(srcProfile, "Network", "Cookies");
  if (fs.existsSync(netCookies)) {
    const netDst = path.join(dstProfile, "Network");
    fs.mkdirSync(netDst, { recursive: true });
    try {
      fs.copyFileSync(netCookies, path.join(netDst, "Cookies"));
      const journal = path.join(srcProfile, "Network", "Cookies-journal");
      if (fs.existsSync(journal)) fs.copyFileSync(journal, path.join(netDst, "Cookies-journal"));
    } catch (e) {
      console.warn("Network Cookies locked; will try CDP attach instead:", e.message);
      throw e;
    }
  }
}

async function main() {
  console.log("Copying Edge profile (cookies)…");
  try {
    copyProfileLite();
  } catch (e) {
    console.error("Profile copy failed (Edge may lock files). Retry after closing Edge tabs if needed:", e.message);
    process.exit(1);
  }

  const context = await chromium.launchPersistentContext(tmpProfile, {
    channel: "msedge",
    headless: false,
    args: ["--disable-blink-features=AutomationControlled", `--profile-directory=${profileName}`],
    viewport: { width: 1400, height: 900 },
  });
  const page = context.pages()[0] || (await context.newPage());
  page.setDefaultTimeout(60000);

  console.log("Opening", URL);
  await page.goto(URL, { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(2500);

  // Dismiss "Proceed with care" if present
  const gotIt = page.getByRole("button", { name: /got it/i });
  if (await gotIt.isVisible().catch(() => false)) {
    await gotIt.click();
    await page.waitForTimeout(500);
  }

  // Open Change nameservers
  const changeBtn = page.getByRole("button", { name: /^change$/i }).first();
  await changeBtn.click({ timeout: 15000 });
  await page.waitForTimeout(1500);

  // Select Custom nameservers
  const custom = page.getByText(/Custom nameservers/i).first();
  await custom.click();
  await page.waitForTimeout(800);

  // Fill NS inputs (placeholders ns1/ns2.example.com)
  const inputs = page.locator('input[placeholder*="example.com"], input[placeholder*="ns"]');
  const count = await inputs.count();
  console.log("NS input count:", count);
  if (count < 2) {
    // fallback: any visible text inputs in dialog
    const dialogInputs = page.locator('[role="dialog"] input, [class*="modal"] input, input[type="text"]');
    const n = await dialogInputs.count();
    console.log("fallback inputs:", n);
    await dialogInputs.nth(0).fill(NS1);
    await dialogInputs.nth(1).fill(NS2);
  } else {
    await inputs.nth(0).click();
    await inputs.nth(0).fill(NS1);
    await inputs.nth(1).click();
    await inputs.nth(1).fill(NS2);
  }

  console.log("Filled", NS1, NS2);
  await page.waitForTimeout(400);

  const save = page.getByRole("button", { name: /Save nameserver settings/i });
  await save.click();
  await page.waitForTimeout(1000);

  // Confirm dialog
  const yes = page.getByRole("button", { name: /Yes,\s*change to Custom/i });
  if (await yes.isVisible().catch(() => false)) {
    await yes.click();
    console.log("Confirmed Custom DNS");
  } else {
    // broader confirm
    const alt = page.getByRole("button", { name: /Yes|Confirm|Change/i }).last();
    if (await alt.isVisible().catch(() => false)) {
      await alt.click();
      console.log("Clicked confirm alt");
    }
  }

  await page.waitForTimeout(3000);
  await page.screenshot({ path: path.join("scripts", "bind-ns-result.png"), fullPage: true });
  console.log("Screenshot scripts/bind-ns-result.png");
  console.log("Done. Check Spaceship UI / Cloudflare zone status.");
  await context.close();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

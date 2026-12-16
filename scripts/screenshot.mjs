// Captures the landing-page hero from the real frontend (web preview) with the sample PDF open.
import { spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const port = 4173;
const url = `http://localhost:${port}/?demo=sample.pdf&annotated=1&panel=chat&demoChat=1`;

const server = spawn("npx", ["vite", "preview", "--port", String(port), "--strictPort"], {
  cwd: root,
  stdio: ["ignore", "pipe", "pipe"],
});

async function waitForServer() {
  for (let i = 0; i < 80; i++) {
    try {
      const res = await fetch(`http://localhost:${port}/`);
      if (res.ok) return;
    } catch {
      // not up yet
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error("vite preview did not start");
}

try {
  await waitForServer();
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || "/usr/bin/chromium", args: ["--no-sandbox"] });
  const context = await browser.newContext({ viewport: { width: 1600, height: 1000 }, deviceScaleFactor: 1.5 });
  const page = await context.newPage();
  page.on("pageerror", (err) => console.error("pageerror:", err.message));
  page.on("console", (msg) => {
    if (msg.type() === "error") console.error("console:", msg.text());
  });
  await page.goto(url, { waitUntil: "networkidle" });
  await page.waitForSelector(".page-frame canvas", { timeout: 20000 });
  await page.waitForFunction(() => document.fonts.status === "loaded", null, { timeout: 15000 }).catch(() => undefined);
  await page.waitForTimeout(1800);
  mkdirSync(resolve(root, "docs/assets"), { recursive: true });
  await page.screenshot({ path: resolve(root, "docs/assets/hero.png"), type: "png" });
  console.log(`Wrote docs/assets/hero.png (${url})`);

  if (process.argv.includes("--check")) {
    const shots = resolve(root, "docs/assets");
    // Also capture light and dark at a narrow width for layout review.
    for (const [name, width, height] of [
      ["shot-light", 1440, 900],
      ["shot-tools", 1440, 900],
    ]) {
      const p2 = await context.newPage();
      await p2.setViewportSize({ width, height });
      const target =
        name === "shot-tools"
          ? `http://localhost:${port}/?demo=sample.pdf&annotated=1&panel=tools`
          : `http://localhost:${port}/?demo=sample.pdf&annotated=1`;
      await p2.goto(target, { waitUntil: "networkidle" });
      await p2.waitForSelector(".page-frame canvas", { timeout: 20000 });
      await p2.waitForTimeout(1600);
      await p2.screenshot({ path: resolve(shots, `${name}.png`) });
      await p2.close();
    }
  }
  await browser.close();
} finally {
  server.kill("SIGTERM");
}

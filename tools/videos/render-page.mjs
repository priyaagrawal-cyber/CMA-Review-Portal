// Open public web pages in a headless browser the way a visitor would, open every fold-out
// section on the page, and return what the page shows. Needed because the institutes' sites
// (ICSI since November 2026) build their pages in the browser: a plain download gets an empty shell.
// Uses the Chrome or Edge already on the machine through its debugging port; no packages.
//
//   node tools/videos/render-page.mjs <url> [<url> ...]      prints each page's text and links

import { spawn } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const BROWSERS = [
  process.env.CHROME_PATH,
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  "C:/Program Files/Microsoft/Edge/Application/msedge.exe",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
];
const PORT = 9347;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function startBrowser() {
  const exe = BROWSERS.find((p) => p && existsSync(p));
  if (!exe) throw new Error("No Chrome or Edge found. Set CHROME_PATH to the browser's .exe.");
  // An absolute profile folder: with a relative one Chrome never opens the debugging port.
  const profile = join(tmpdir(), "video-tools-browser-profile");
  mkdirSync(profile, { recursive: true });
  const child = spawn(exe, [
    "--headless=new", "--disable-gpu", "--no-first-run", "--no-default-browser-check",
    `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, "about:blank",
  ], { stdio: "ignore" });
  for (let i = 0; i < 80; i++) {
    try {
      if ((await fetch(`http://127.0.0.1:${PORT}/json/version`)).ok) return child;
    } catch { /* not up yet */ }
    await sleep(250);
  }
  child.kill();
  throw new Error("The browser did not start.");
}

function connect(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let id = 0;
  const waiting = new Map();
  ws.addEventListener("message", (ev) => {
    const msg = JSON.parse(ev.data);
    const w = msg.id && waiting.get(msg.id);
    if (!w) return;
    waiting.delete(msg.id);
    msg.error ? w.reject(new Error(msg.error.message)) : w.resolve(msg.result);
  });
  const ready = new Promise((resolve, reject) => {
    ws.addEventListener("open", resolve);
    ws.addEventListener("error", () => reject(new Error("Could not connect to the browser.")));
  });
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const n = ++id;
    waiting.set(n, { resolve, reject });
    ws.send(JSON.stringify({ id: n, method, params }));
  });
  return { ready, send, close: () => ws.close() };
}

// Runs inside the page: open every closed fold-out section; returns how many it opened.
const OPEN_FOLD_OUTS = `(() => {
  const root = document.querySelector('main') || document.body;
  let n = 0;
  for (const b of root.querySelectorAll('button')) {
    if (b.dataset.opened) continue;
    if (!(b.querySelector('svg[class*="chevron"]') || b.getAttribute('aria-expanded') === 'false')) continue;
    b.dataset.opened = '1';
    b.click();
    n++;
  }
  return n;
})()`;

async function renderOne(url) {
  const tab = await (await fetch(`http://127.0.0.1:${PORT}/json/new?about:blank`, { method: "PUT" })).json();
  const cdp = connect(tab.webSocketDebuggerUrl);
  await cdp.ready;
  const evaluate = async (expression) => (await cdp.send("Runtime.evaluate", { expression, returnByValue: true })).result.value;
  try {
    await cdp.send("Page.enable");
    await cdp.send("Runtime.enable");
    await cdp.send("Page.navigate", { url });
    // Wait until the page has filled in its content and stopped changing.
    let last = -1, steady = 0;
    for (let i = 0; i < 80 && steady < 4; i++) {
      await sleep(500);
      const len = (await evaluate("(document.querySelector('main')||document.body).innerText.length")) || 0;
      steady = len === last && len > 0 ? steady + 1 : 0;
      last = len;
    }
    let opened = 0;
    for (let pass = 0; pass < 8; pass++) {
      const n = await evaluate(OPEN_FOLD_OUTS);
      if (!n) break;
      opened += n;
      await sleep(900);
    }
    const html = await evaluate("(document.querySelector('main')||document.body).outerHTML");
    const title = await evaluate("document.title");
    return { url, title, html, opened };
  } finally {
    cdp.close();
    await fetch(`http://127.0.0.1:${PORT}/json/close/${tab.id}`).catch(() => {});
  }
}

export const plain = (s) => String(s).replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/&nbsp;/g, " ")
  .replace(/&#x27;|&#39;/g, "'").replace(/&quot;/g, '"').replace(/[\u200B-\u200D\uFEFF]/g, "").replace(/\s+/g, " ").trim();

/** The links a rendered page shows, in page order: [{text, url}]. A PDF opened through the site's viewer is unwrapped. */
export function pageLinks(html, base) {
  const out = [];
  const seen = new Set();
  for (const m of html.matchAll(/<a[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi)) {
    let url = m[1].replace(/&amp;/g, "&");
    const viewer = /pdf-viewer\?src=([^&]+)/.exec(url);
    if (viewer) url = decodeURIComponent(viewer[1]);
    try { url = new URL(url, base).href; } catch { continue; }
    const text = plain(m[2]);
    if (seen.has(`${url}|${text}`)) continue;
    seen.add(`${url}|${text}`);
    out.push({ text, url });
  }
  return out;
}

/** Render each URL; returns [{url, title, html, opened, links}] (or {url, error}). */
export async function renderPages(urls) {
  const browser = await startBrowser();
  const out = [];
  try {
    for (const url of urls) {
      try {
        const page = await renderOne(url);
        out.push({ ...page, links: pageLinks(page.html, url) });
      } catch (err) {
        out.push({ url, error: err.message });
      }
    }
  } finally {
    browser.kill();
  }
  return out;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const urls = process.argv.slice(2).filter((a) => /^https?:/.test(a));
  if (!urls.length) {
    console.error("Give one or more page addresses.");
    process.exit(1);
  }
  for (const p of await renderPages(urls)) {
    console.log(`\n=== ${p.url}`);
    if (p.error) { console.log(`FAILED: ${p.error}`); continue; }
    console.log(`${p.title}\n${plain(p.html).slice(0, 4000)}`);
    for (const l of p.links) console.log(` - ${l.text.slice(0, 160)} => ${l.url}`);
  }
}

#!/usr/bin/env node
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { parseArgs } from "node:util";
import { DEFAULT_PROFILE_DIR, scrapeMany } from "./scrape.js";
import { ScrapeError, type WaitUntil } from "./types.js";

const WAIT_UNTIL_VALUES = new Set<WaitUntil>([
  "load",
  "domcontentloaded",
  "networkidle",
  "commit",
]);

function printHelp(): void {
  process.stdout.write(`headless-html — scrape rendered HTML with headless Chromium

Usage:
  headless-html <url> [more urls...] [options]

Options:
  --out <path>           Write HTML to a file (single URL) or a directory (multiple URLs)
  --json                 Print JSON metadata plus HTML instead of raw HTML
  --selector <css>       Wait for a CSS selector after the page loads
  --timeout <ms>         Navigation timeout in milliseconds (default: 30000)
  --wait-until <event>   load | domcontentloaded | networkidle | commit
  --user-agent <string>  Override the browser user agent
  --max-bytes <n>        Maximum rendered HTML size in bytes (default: 5000000)
  --profile <dir>        Reuse a persistent Chromium profile directory
  --login                Open a visible browser, wait for manual login, then scrape
  --headed               Show the Chromium window while scraping
  --connect <url>        Attach to Chrome already running with remote debugging
  -h, --help             Show this help

Examples:
  headless-html https://example.com
  headless-html https://example.com --out page.html
  headless-html https://example.com https://example.org --out ./pages --json
  headless-html https://example.com/account --login --out page.html
  headless-html https://example.com/account --profile .browser-profile --out page.html
  headless-html https://example.com/account --connect http://127.0.0.1:9222 --out page.html
`);
}

function fail(message: string, exitCode = 1): never {
  process.stderr.write(`${message}\n`);
  process.exit(exitCode);
  throw new Error(message);
}

function parsePositiveInt(value: string | undefined, flag: string): number | undefined {
  if (value === undefined) {
    return undefined;
  }
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    fail(`${flag} must be a positive integer.`);
  }
  return parsed;
}

function slugFromUrl(url: string, index: number): string {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.replace(/[^a-zA-Z0-9.-]/g, "_");
    const pathPart = parsed.pathname.replace(/[^a-zA-Z0-9.-]/g, "_").replace(/^_+|_+$/g, "");
    const base = [host, pathPart].filter(Boolean).join("_") || `page-${index + 1}`;
    return `${String(index + 1).padStart(2, "0")}-${base}.html`;
  } catch {
    return `${String(index + 1).padStart(2, "0")}-page.html`;
  }
}

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      out: { type: "string" },
      json: { type: "boolean", default: false },
      selector: { type: "string" },
      timeout: { type: "string" },
      "wait-until": { type: "string" },
      "user-agent": { type: "string" },
      "max-bytes": { type: "string" },
      profile: { type: "string" },
      login: { type: "boolean", default: false },
      headed: { type: "boolean", default: false },
      connect: { type: "string" },
      help: { type: "boolean", short: "h", default: false },
    },
  });

  if (values.help || positionals.length === 0) {
    printHelp();
    process.exit(values.help ? 0 : 1);
  }

  const waitUntilRaw = values["wait-until"];
  if (waitUntilRaw && !WAIT_UNTIL_VALUES.has(waitUntilRaw as WaitUntil)) {
    fail(`--wait-until must be one of: ${[...WAIT_UNTIL_VALUES].join(", ")}`);
  }

  const login = Boolean(values.login);
  const headed = Boolean(values.headed) || login;
  const options = {
    timeoutMs: parsePositiveInt(values.timeout, "--timeout"),
    waitUntil: waitUntilRaw as WaitUntil | undefined,
    waitForSelector: values.selector,
    userAgent: values["user-agent"],
    maxHtmlBytes: parsePositiveInt(values["max-bytes"], "--max-bytes"),
    profileDir: values.profile ?? (login ? DEFAULT_PROFILE_DIR : undefined),
    login,
    headless: headed ? false : undefined,
    connectUrl: values.connect,
  };

  const results = await scrapeMany(positionals, options);

  if (values.out) {
    if (results.length === 1) {
      const target = path.resolve(values.out);
      await mkdir(path.dirname(target), { recursive: true });
      const payload = values.json
        ? `${JSON.stringify(results[0], null, 2)}\n`
        : results[0].html;
      await writeFile(target, payload, "utf8");
      process.stderr.write(`Wrote ${target}\n`);
    } else {
      const dir = path.resolve(values.out);
      await mkdir(dir, { recursive: true });
      for (const [index, result] of results.entries()) {
        const filename = values.json
          ? slugFromUrl(result.requestedUrl, index).replace(/\.html$/, ".json")
          : slugFromUrl(result.requestedUrl, index);
        const target = path.join(dir, filename);
        const payload = values.json
          ? `${JSON.stringify(result, null, 2)}\n`
          : result.html;
        await writeFile(target, payload, "utf8");
        process.stderr.write(`Wrote ${target}\n`);
      }
    }
    return;
  }

  if (values.json) {
    const payload = results.length === 1 ? results[0] : results;
    process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
    return;
  }

  if (results.length === 1) {
    process.stdout.write(results[0].html);
    if (!results[0].html.endsWith("\n")) {
      process.stdout.write("\n");
    }
    return;
  }

  for (const result of results) {
    process.stdout.write(`<!-- ${result.finalUrl} -->\n`);
    process.stdout.write(result.html);
    if (!result.html.endsWith("\n")) {
      process.stdout.write("\n");
    }
  }
}

main().catch((error: unknown) => {
  if (error instanceof ScrapeError) {
    fail(`${error.code}: ${error.message}`);
  }
  const message = error instanceof Error ? error.message : String(error);
  fail(message);
});

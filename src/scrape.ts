import { chromium, type Browser } from "playwright";
import { parseRequestedUrl } from "./url.js";
import {
  ScrapeError,
  type ScrapeOptions,
  type ScrapeResult,
  type WaitUntil,
} from "./types.js";

const DEFAULT_TIMEOUT_MS = 30_000;
const DEFAULT_MAX_HTML_BYTES = 5_000_000;
const DEFAULT_WAIT_UNTIL: WaitUntil = "networkidle";

function resolveOptions(options: ScrapeOptions = {}) {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxHtmlBytes = options.maxHtmlBytes ?? DEFAULT_MAX_HTML_BYTES;
  const waitUntil = options.waitUntil ?? DEFAULT_WAIT_UNTIL;

  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    throw new ScrapeError("INVALID_OPTION", "timeoutMs must be a positive number.");
  }
  if (!Number.isFinite(maxHtmlBytes) || maxHtmlBytes <= 0) {
    throw new ScrapeError(
      "INVALID_OPTION",
      "maxHtmlBytes must be a positive number.",
    );
  }

  return {
    timeoutMs,
    maxHtmlBytes,
    waitUntil,
    waitForSelector: options.waitForSelector?.trim() || undefined,
    userAgent: options.userAgent?.trim() || undefined,
  };
}

async function withBrowser<T>(fn: (browser: Browser) => Promise<T>): Promise<T> {
  const browser = await chromium.launch({ headless: true });
  try {
    return await fn(browser);
  } finally {
    await browser.close();
  }
}

export async function scrapeHtml(
  requestedUrl: string,
  options: ScrapeOptions = {},
): Promise<ScrapeResult> {
  const url = parseRequestedUrl(requestedUrl);
  const resolved = resolveOptions(options);

  return withBrowser(async (browser) => {
    const context = await browser.newContext({
      userAgent: resolved.userAgent,
      javaScriptEnabled: true,
    });
    const page = await context.newPage();
    page.setDefaultTimeout(resolved.timeoutMs);
    page.setDefaultNavigationTimeout(resolved.timeoutMs);

    try {
      const response = await page.goto(url.toString(), {
        waitUntil: resolved.waitUntil,
        timeout: resolved.timeoutMs,
      });

      if (resolved.waitForSelector) {
        await page.waitForSelector(resolved.waitForSelector, {
          timeout: resolved.timeoutMs,
        });
      }

      const html = await page.content();
      const htmlBytes = Buffer.byteLength(html, "utf8");
      if (htmlBytes > resolved.maxHtmlBytes) {
        throw new ScrapeError(
          "HTML_TOO_LARGE",
          `Rendered HTML is ${htmlBytes} bytes, which exceeds the ${resolved.maxHtmlBytes} byte limit.`,
        );
      }

      return {
        requestedUrl: url.toString(),
        finalUrl: page.url(),
        status: response?.status() ?? null,
        title: await page.title(),
        html,
        fetchedAt: new Date().toISOString(),
      };
    } catch (error) {
      if (error instanceof ScrapeError) {
        throw error;
      }
      const message = error instanceof Error ? error.message : String(error);
      throw new ScrapeError("SCRAPE_FAILED", `Failed to scrape ${url}: ${message}`);
    } finally {
      await context.close();
    }
  });
}

export async function scrapeMany(
  urls: string[],
  options: ScrapeOptions = {},
): Promise<ScrapeResult[]> {
  if (urls.length === 0) {
    throw new ScrapeError("INVALID_URL", "At least one webpage URL is required.");
  }

  const results: ScrapeResult[] = [];
  for (const url of urls) {
    results.push(await scrapeHtml(url, options));
  }
  return results;
}

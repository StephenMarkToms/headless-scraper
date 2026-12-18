import { mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import {
  chromium,
  type Browser,
  type BrowserContext,
  type Page,
} from "playwright";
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
export const DEFAULT_PROFILE_DIR = ".browser-profile";
const STORAGE_STATE_FILE = "headless-html-storage.json";

type ResolvedOptions = {
  timeoutMs: number;
  maxHtmlBytes: number;
  waitUntil: WaitUntil;
  waitForSelector?: string;
  userAgent?: string;
  profileDir?: string;
  headless: boolean;
  login: boolean;
  waitForLogin: (page: Page) => Promise<void>;
  connectUrl?: string;
};

function resolveOptions(options: ScrapeOptions = {}): ResolvedOptions {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxHtmlBytes = options.maxHtmlBytes ?? DEFAULT_MAX_HTML_BYTES;
  const waitUntil = options.waitUntil ?? DEFAULT_WAIT_UNTIL;
  const login = options.login ?? false;
  const connectUrl = options.connectUrl?.trim() || undefined;
  const profileDirRaw = options.profileDir?.trim() || (login ? DEFAULT_PROFILE_DIR : undefined);

  if (connectUrl) {
    let parsed: URL;
    try {
      parsed = new URL(connectUrl);
    } catch {
      throw new ScrapeError(
        "INVALID_OPTION",
        `Could not parse connectUrl: ${connectUrl}`,
      );
    }
    if (!["http:", "https:", "ws:", "wss:"].includes(parsed.protocol)) {
      throw new ScrapeError(
        "INVALID_OPTION",
        "connectUrl must be an http(s) or ws(s) URL.",
      );
    }
  }

  if (connectUrl && login) {
    throw new ScrapeError(
      "INVALID_OPTION",
      "Use --connect or --login, not both. Log in using the already running Chrome window, then scrape with --connect.",
    );
  }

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
    profileDir: profileDirRaw ? path.resolve(profileDirRaw) : undefined,
    headless: options.headless ?? !login,
    login,
    waitForLogin: options.waitForLogin ?? waitForManualLogin,
    connectUrl,
  };
}

export async function waitForManualLogin(): Promise<void> {
  if (!process.stdin.isTTY) {
    throw new ScrapeError(
      "LOGIN_REQUIRED",
      "Manual login needs an interactive terminal. Re-run with --login in a TTY, then press Enter after signing in.",
    );
  }

  process.stderr.write(
    "Log in using the Chromium window, then return here and press Enter to scrape.\n",
  );

  await new Promise<void>((resolve, reject) => {
    const onData = () => {
      cleanup();
      resolve();
    };
    const onError = (error: Error) => {
      cleanup();
      reject(error);
    };
    const cleanup = () => {
      process.stdin.off("data", onData);
      process.stdin.off("error", onError);
      process.stdin.pause();
    };

    process.stdin.resume();
    process.stdin.once("data", onData);
    process.stdin.once("error", onError);
  });
}

function storageStatePath(profileDir: string): string {
  return path.join(profileDir, STORAGE_STATE_FILE);
}

async function restoreStorageState(
  context: BrowserContext,
  profileDir: string,
): Promise<void> {
  let raw: string;
  try {
    raw = await readFile(storageStatePath(profileDir), "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return;
    }
    throw error;
  }

  const state = JSON.parse(raw) as {
    cookies?: Parameters<BrowserContext["addCookies"]>[0];
    origins?: Array<{
      origin: string;
      localStorage?: Array<{ name: string; value: string }>;
    }>;
  };

  if (state.cookies?.length) {
    await context.addCookies(state.cookies);
  }

  for (const origin of state.origins ?? []) {
    if (!origin.localStorage?.length) {
      continue;
    }
    const page = await context.newPage();
    try {
      await page.goto(origin.origin, { waitUntil: "domcontentloaded" });
      await page.evaluate((entries) => {
        for (const { name, value } of entries) {
          localStorage.setItem(name, value);
        }
      }, origin.localStorage);
    } finally {
      await page.close();
    }
  }
}

async function withContext<T>(
  options: ResolvedOptions,
  fn: (context: BrowserContext) => Promise<T>,
): Promise<T> {
  if (options.connectUrl) {
    let browser: Browser;
    try {
      browser = await chromium.connectOverCDP(options.connectUrl);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw new ScrapeError(
        "CONNECT_FAILED",
        `Could not attach to Chrome at ${options.connectUrl}. Start Chrome with --remote-debugging-port=9222, then retry. ${message}`,
      );
    }

    try {
      const context = browser.contexts()[0];
      if (!context) {
        throw new ScrapeError(
          "CONNECT_FAILED",
          `Chrome at ${options.connectUrl} has no open browser context.`,
        );
      }
      return await fn(context);
    } finally {
      await browser.close();
    }
  }

  if (options.profileDir) {
    await mkdir(options.profileDir, { recursive: true });
    const context = await chromium.launchPersistentContext(options.profileDir, {
      headless: options.headless,
      userAgent: options.userAgent,
      javaScriptEnabled: true,
    });
    try {
      await restoreStorageState(context, options.profileDir);
      const result = await fn(context);
      await context.storageState({ path: storageStatePath(options.profileDir) });
      return result;
    } finally {
      await context.close();
    }
  }

  const browser: Browser = await chromium.launch({ headless: options.headless });
  try {
    const context = await browser.newContext({
      userAgent: options.userAgent,
      javaScriptEnabled: true,
    });
    try {
      return await fn(context);
    } finally {
      await context.close();
    }
  } finally {
    await browser.close();
  }
}

function isHttpPage(page: Page): boolean {
  return page.url().startsWith("http://") || page.url().startsWith("https://");
}

async function getPage(
  context: BrowserContext,
  preferredUrl?: string,
): Promise<Page> {
  const pages = context.pages().filter(isHttpPage);
  if (preferredUrl) {
    const preferred = parseRequestedUrl(preferredUrl).toString();
    const match = pages.find((page) => {
      try {
        return new URL(page.url()).href === preferred || page.url().startsWith(preferred);
      } catch {
        return false;
      }
    });
    if (match) {
      return match;
    }
  }

  return pages[0] ?? context.pages()[0] ?? (await context.newPage());
}

async function scrapePage(
  page: Page,
  requestedUrl: string,
  options: ResolvedOptions,
): Promise<ScrapeResult> {
  const url = parseRequestedUrl(requestedUrl);
  page.setDefaultTimeout(options.timeoutMs);
  page.setDefaultNavigationTimeout(options.timeoutMs);

  try {
    const response = await page.goto(url.toString(), {
      waitUntil: options.waitUntil,
      timeout: options.timeoutMs,
    });

    if (options.waitForSelector) {
      await page.waitForSelector(options.waitForSelector, {
        timeout: options.timeoutMs,
      });
    }

    const html = await page.content();
    const htmlBytes = Buffer.byteLength(html, "utf8");
    if (htmlBytes > options.maxHtmlBytes) {
      throw new ScrapeError(
        "HTML_TOO_LARGE",
        `Rendered HTML is ${htmlBytes} bytes, which exceeds the ${options.maxHtmlBytes} byte limit.`,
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
  }
}

async function runManualLogin(
  context: BrowserContext,
  loginUrl: string,
  options: ResolvedOptions,
): Promise<void> {
  const page = await getPage(context);
  page.setDefaultTimeout(options.timeoutMs);
  page.setDefaultNavigationTimeout(options.timeoutMs);

  try {
    await page.goto(parseRequestedUrl(loginUrl).toString(), {
      waitUntil: options.waitUntil,
      timeout: options.timeoutMs,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new ScrapeError(
      "SCRAPE_FAILED",
      `Failed to open ${loginUrl} for login: ${message}`,
    );
  }

  process.stderr.write(`Opened ${page.url()} for manual login.\n`);
  await options.waitForLogin(page);
}

export async function scrapeHtml(
  requestedUrl: string,
  options: ScrapeOptions = {},
): Promise<ScrapeResult> {
  const [result] = await scrapeMany([requestedUrl], options);
  return result;
}

export async function scrapeMany(
  urls: string[],
  options: ScrapeOptions = {},
): Promise<ScrapeResult[]> {
  if (urls.length === 0) {
    throw new ScrapeError("INVALID_URL", "At least one webpage URL is required.");
  }

  const resolved = resolveOptions(options);
  if (resolved.login && !options.waitForLogin && !process.stdin.isTTY) {
    throw new ScrapeError(
      "LOGIN_REQUIRED",
      "Manual login needs an interactive terminal. Re-run with --login in a TTY, then press Enter after signing in.",
    );
  }

  return withContext(resolved, async (context) => {
    if (resolved.login) {
      await runManualLogin(context, urls[0], resolved);
    }

    const page = await getPage(context, urls[0]);
    const results: ScrapeResult[] = [];
    for (const url of urls) {
      results.push(await scrapePage(page, url, resolved));
    }
    return results;
  });
}

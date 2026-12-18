import type { Page } from "playwright";

export type WaitUntil = "load" | "domcontentloaded" | "networkidle" | "commit";

export type ScrapeOptions = {
  /** Navigation and selector timeout in milliseconds. Default: 30000. */
  timeoutMs?: number;
  /** When Playwright considers navigation finished. Default: "networkidle". */
  waitUntil?: WaitUntil;
  /** Optional CSS selector to wait for after navigation. */
  waitForSelector?: string;
  /** Override the browser user agent. */
  userAgent?: string;
  /** Reject HTML larger than this many bytes. Default: 5_000_000. */
  maxHtmlBytes?: number;
  /**
   * Directory for a persistent Chromium profile. Cookies and local storage
   * survive across runs. Default when `login` is true: `.browser-profile`.
   */
  profileDir?: string;
  /** Run Chromium without a visible window. Default: true, unless `login` is true. */
  headless?: boolean;
  /**
   * Open the target page in a visible browser and wait for a manual login
   * before scraping. Implies a persistent profile and `headless: false`.
   */
  login?: boolean;
  /**
   * Called after the login page is opened. Defaults to waiting for Enter on stdin.
   */
  waitForLogin?: (page: Page) => Promise<void>;
  /**
   * Attach to an already running Chrome with remote debugging, for example
   * `http://127.0.0.1:9222`. Uses that browser's existing logged-in session.
   */
  connectUrl?: string;
};

export type ScrapeResult = {
  requestedUrl: string;
  finalUrl: string;
  status: number | null;
  title: string;
  html: string;
  fetchedAt: string;
};

export class ScrapeError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = "ScrapeError";
    this.code = code;
  }
}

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

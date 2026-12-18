import { ScrapeError } from "./types.js";

const ALLOWED_PROTOCOLS = new Set(["http:", "https:"]);

export function parseRequestedUrl(raw: string): URL {
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new ScrapeError("INVALID_URL", "A webpage URL is required.");
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new ScrapeError(
      "INVALID_URL",
      `Could not parse URL: ${trimmed}`,
    );
  }

  if (!ALLOWED_PROTOCOLS.has(parsed.protocol)) {
    throw new ScrapeError(
      "INVALID_URL",
      `Only http and https URLs can be scraped. Received: ${parsed.protocol}`,
    );
  }

  if (!parsed.hostname) {
    throw new ScrapeError("INVALID_URL", "URL is missing a hostname.");
  }

  return parsed;
}

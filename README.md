# headless-html

Scrape the rendered HTML of requested webpages with a headless Chromium browser.

The scraper opens each URL in Playwright, waits for the page to finish loading (including JavaScript), and returns the final DOM as HTML.

## Requirements

- Node.js 20 or newer
- Network access to the pages you want to scrape

## Setup

```bash
npm install
npm run build
```

`npm install` also downloads Playwright's Chromium build.

## CLI

Scrape one page and print the HTML:

```bash
npx headless-html https://example.com
```

During development, before a build:

```bash
npm run scrape -- https://example.com
```

Save the HTML to a file:

```bash
npx headless-html https://example.com --out page.html
```

Scrape several pages into a directory:

```bash
npx headless-html https://example.com https://example.org --out ./pages
```

Return JSON with the final URL, status, title, and HTML:

```bash
npx headless-html https://example.com --json
```

Wait for a specific element on a JavaScript-heavy page:

```bash
npx headless-html https://example.com --selector "main" --wait-until networkidle
```

## Manual login

If a page redirects to a login screen, open a visible Chromium window, sign in yourself, then scrape with that session:

```bash
npm run scrape -- https://example.com/account --login --out page.html
```

`--login` stores the Chromium profile and session cookies in `.browser-profile` by default. After you finish signing in, return to the terminal and press Enter. Later scrapes can reuse the saved session:

```bash
npm run scrape -- https://example.com/account --profile .browser-profile --out page.html
```

Use `--headed` if you want to watch a scrape without pausing for login. Keep the profile directory private; it contains session cookies.

If a site blocks Playwright's test browser, log in using your installed Google Chrome and attach the scraper to that session:

```bash
"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" \
  --remote-debugging-port=9222 \
  --user-data-dir="$HOME/.headless-scraper-chrome"
```

Then, after you have signed in:

```bash
npm run scrape -- https://example.com/account --connect http://127.0.0.1:9222 --out page.html
```

### Options

| Flag | Description |
| --- | --- |
| `--out <path>` | Write HTML to a file, or to a directory when scraping multiple URLs |
| `--json` | Print metadata and HTML as JSON |
| `--selector <css>` | Wait for a CSS selector after navigation |
| `--timeout <ms>` | Navigation timeout (default `30000`) |
| `--wait-until <event>` | `load`, `domcontentloaded`, `networkidle` (default), or `commit` |
| `--user-agent <string>` | Override the browser user agent |
| `--max-bytes <n>` | Reject HTML larger than this many bytes (default `5000000`) |
| `--profile <dir>` | Reuse a persistent Chromium profile directory |
| `--login` | Open a visible browser, wait for manual login, then scrape |
| `--headed` | Show the Chromium window while scraping |
| `--connect <url>` | Attach to Chrome already running with remote debugging |

Only `http` and `https` URLs are accepted.

## Library

```ts
import { scrapeHtml } from "headless-html";

const result = await scrapeHtml("https://example.com", {
  waitUntil: "networkidle",
  waitForSelector: "main",
});

const authenticated = await scrapeHtml("https://example.com/account", {
  login: true,
  profileDir: ".browser-profile",
});

console.log(result.title);
console.log(result.html);
```

`scrapeHtml` returns:

- `requestedUrl` — the URL you asked for
- `finalUrl` — the URL after redirects
- `status` — HTTP status of the main document, if available
- `title` — document title
- `html` — rendered HTML
- `fetchedAt` — ISO timestamp

## Notes

This tool is meant for pages you are allowed to fetch. Respect each site's terms, `robots.txt`, and rate limits. The browser runs locally and does not keep scrape results unless you write them to disk.

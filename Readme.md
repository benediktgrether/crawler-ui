# Crawler UI (Node.js + Web UI)

A small Node.js website crawler with a web interface.  
Enter a **Start URL** + **Search word/text**, run the crawler, and watch **live progress + logs + matches** in the browser.  
Exports matches to **CSV** for download.

## Features

- ✅ Crawl pages starting from a URL (same-origin by default)
- ✅ Search for a text/word in the page body
- ✅ Live progress (visited, matches, current URL, progress bar)
- ✅ Live logs stream
- ✅ CSV export of matches
- ✅ Throttling (`delayBetweenRequests`) + 429 retry support

## Tech Stack

- **Backend:** Node.js, Express
- **Crawler:** axios + cheerio
- **Realtime updates:** Socket.IO
- **UI:** Static HTML (Tailwind CDN)

---

## Project Structure

```txt
crawler-ui/
  server.js
  package.json
  public/
    index.html
```

---

## Requirements

- Node.js **18+** recommended (works with 16+ in many cases, but 18+ is safer)
- npm

---

## Install & Run

```bash
npm install
npm run dev
```

Open in your browser:

- http://localhost:3000

---

## Usage (UI)

1. **Start URL**: e.g. `https://example.com/`
2. **Search Word / Text**: e.g. `privacy`
3. Optional:
   - **Delay (ms)**: throttle requests
   - **Max retries (429)**: retry on rate limits
   - **Max pages**: safety limit
   - **User-Agent**: set a custom UA string
4. Click **Start Crawl**
5. When done, click **Download CSV**

---

## API

### `POST /api/start`

Starts a crawl job.

**Body (JSON):**

```json
{
  "startUrl": "https://example.com/",
  "targetWord": "privacy",
  "delayBetweenRequests": 150,
  "maxRetries": 2,
  "maxPages": 300,
  "sameOriginOnly": true,
  "userAgent": "Mozilla/5.0 (compatible; crawler-ui/1.0)"
}
```

**Response:**

```json
{ "jobId": "..." }
```

### `GET /download/:jobId`

Downloads the CSV export for that job.

---

## Notes & Tips

### 1) Rate limits (429)

If a site rate-limits you:

- increase `delayBetweenRequests` (e.g. 300–1000ms)
- increase `maxRetries`
- consider crawling fewer pages (lower `maxPages`)

### 2) Duplicate URLs

The crawler normalizes URLs by removing `#hash`.  
If you want to also ignore `?query=params` (UTM etc.), add a normalizer in `server.js`.

### 3) Same-origin crawling

`sameOriginOnly` is `true` by default so you don’t crawl external websites unintentionally.

### 4) Robots.txt / Terms

Always respect a website’s robots/terms and crawl responsibly.

---

## Roadmap (Nice upgrades)

- Stop button (cancel running crawl)
- Regex / exact word mode
- Context snippet around the match
- Sitemap-first crawl (faster and fewer duplicates)
- Export non-matches or status codes

---

## License

MIT — do whatever you want, but no warranty.

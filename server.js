const path = require('path');
const fs = require('fs');
const http = require('http');
const express = require('express');
const { Server } = require('socket.io');

const axios = require('axios');
const cheerio = require('cheerio');
const { URL } = require('url');
const createCsvWriter = require('csv-writer').createObjectCsvWriter;

const app = express();
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

const server = http.createServer(app);
const io = new Server(server, { cors: { origin: '*' } });

// ==============================
// ✅ CSV EXPORT DIRECTORY
// ==============================
const EXPORT_DIR = path.join(__dirname, 'exports');

// Ensure directory exists
if (!fs.existsSync(EXPORT_DIR)) {
    fs.mkdirSync(EXPORT_DIR, { recursive: true });
}

// ---- in-memory job store ----
const jobs = new Map(); // jobId -> { status, aborted, csvPath, ... }

function makeJobId() {
    return `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function sleep(ms) {
    return new Promise((r) => setTimeout(r, ms));
}

async function fetchWithRetry(
    url,
    { maxRetries, delayBetweenRequests, userAgent }
) {
    let retries = maxRetries;

    while (true) {
        try {
            const res = await axios.get(url, {
                headers: {
                    'User-Agent':
                        userAgent || 'Mozilla/5.0 (compatible; crawler-ui/1.0)',
                },
                timeout: 20000,
                validateStatus: (s) => s >= 200 && s < 400,
            });
            return res.data;
        } catch (err) {
            const status = err?.response?.status;

            if (status === 429 && retries > 0) {
                await sleep(delayBetweenRequests);
                retries--;
                continue;
            }

            return null;
        }
    }
}

async function runCrawl(jobId, opts) {
    const {
        startUrl,
        targetWord,
        delayBetweenRequests,
        maxRetries,
        maxPages,
        sameOriginOnly,
        userAgent,
    } = opts;

    const visited = new Set();
    const matches = [];

    const origin = new URL(startUrl).origin;

    // ✅ Save CSV into ./exports
    const csvPath = path.join(EXPORT_DIR, `matches-${jobId}.csv`);

    const csvWriter = createCsvWriter({
        path: csvPath,
        header: [
            { id: 'url', title: 'URL' },
            { id: 'status', title: 'Status' },
        ],
    });

    function emit(type, payload) {
        io.to(jobId).emit(type, payload);
    }

    function updateJob(partial) {
        const prev = jobs.get(jobId) || {};
        jobs.set(jobId, { ...prev, ...partial });
    }

    function isAborted() {
        return Boolean(jobs.get(jobId)?.aborted);
    }

    function abortNow(reason = 'aborted by user') {
        updateJob({ status: 'aborted', finishedAt: Date.now() });
        emit('log', { level: 'warn', message: `Crawl ${reason}.` });
        emit('aborted', { jobId });
    }

    async function crawl(url) {
        if (isAborted()) return;
        if (visited.has(url)) return;
        if (visited.size >= maxPages) return;

        visited.add(url);

        updateJob({
            visitedCount: visited.size,
            matchCount: matches.length,
            currentUrl: url,
        });

        emit('progress', {
            visitedCount: visited.size,
            matchCount: matches.length,
            currentUrl: url,
            maxPages,
        });

        const html = await fetchWithRetry(url, {
            maxRetries,
            delayBetweenRequests,
            userAgent,
        });

        if (isAborted()) return;

        if (!html) {
            emit('log', { level: 'warn', message: `Failed to fetch: ${url}` });
            return;
        }

        const $ = cheerio.load(html);
        const pageText = $('body').text();

        if (pageText.includes(targetWord)) {
            matches.push({ url, status: 'Found' });
            emit('match', { url });
            emit('log', {
                level: 'info',
                message: `Found "${targetWord}" on: ${url}`,
            });
        } else {
            emit('log', { level: 'debug', message: `No match on: ${url}` });
        }

        const links = $('a')
            .map((_, a) => $(a).attr('href'))
            .get()
            .filter(
                (href) =>
                    href &&
                    !href.startsWith('mailto:') &&
                    !href.startsWith('tel:') &&
                    !href.startsWith('javascript:')
            );

        for (const link of links) {
            if (isAborted()) break;
            if (visited.size >= maxPages) break;

            let absoluteUrl;
            try {
                absoluteUrl = new URL(link, url).toString();
            } catch {
                continue;
            }

            // Normalize: remove hash
            absoluteUrl = absoluteUrl.split('#')[0];

            if (sameOriginOnly && !absoluteUrl.startsWith(origin)) continue;

            await sleep(delayBetweenRequests);
            if (isAborted()) break;

            await crawl(absoluteUrl);
        }
    }

    updateJob({
        status: 'running',
        startedAt: Date.now(),
        visitedCount: 0,
        matchCount: 0,
        csvPath,
        aborted: false,
    });

    emit('log', { level: 'info', message: `Starting crawl: ${startUrl}` });

    try {
        if (isAborted()) {
            abortNow();
            return;
        }

        await crawl(startUrl);

        if (isAborted()) {
            abortNow();
            return;
        }

        // Write CSV only if not aborted
        if (!isAborted()) {
            await csvWriter.writeRecords(matches.length ? matches : []);
        }

        updateJob({
            status: 'done',
            finishedAt: Date.now(),
            visitedCount: visited.size,
            matchCount: matches.length,
            matches,
        });

        emit('done', {
            visitedCount: visited.size,
            matchCount: matches.length,
            downloadCsv: `/download/${jobId}`,
        });
    } catch (e) {
        if (isAborted()) {
            abortNow();
            return;
        }

        updateJob({ status: 'error', error: String(e) });
        emit('error', { message: String(e) });
    }
}

// ---- API ----
app.post('/api/start', (req, res) => {
    const {
        startUrl,
        targetWord,
        delayBetweenRequests = 150,
        maxRetries = 2,
        maxPages = 300,
        sameOriginOnly = true,
        userAgent = 'Mozilla/5.0 (compatible; crawler-ui/1.0)',
    } = req.body || {};

    if (!startUrl || !targetWord) {
        return res
            .status(400)
            .json({ error: 'startUrl and targetWord are required' });
    }

    let parsed;
    try {
        parsed = new URL(startUrl);
    } catch {
        return res.status(400).json({ error: 'Invalid startUrl' });
    }

    if (!['http:', 'https:'].includes(parsed.protocol)) {
        return res.status(400).json({ error: 'startUrl must be http/https' });
    }

    const jobId = makeJobId();
    jobs.set(jobId, { status: 'queued', aborted: false });

    runCrawl(jobId, {
        startUrl,
        targetWord,
        delayBetweenRequests: Number(delayBetweenRequests),
        maxRetries: Number(maxRetries),
        maxPages: Number(maxPages),
        sameOriginOnly: Boolean(sameOriginOnly),
        userAgent: String(userAgent),
    });

    res.json({ jobId });
});

// ✅ Abort endpoint
app.post('/api/abort/:jobId', (req, res) => {
    const { jobId } = req.params;
    const job = jobs.get(jobId);

    if (!job) {
        return res.status(404).json({ error: 'Job not found' });
    }

    jobs.set(jobId, {
        ...job,
        aborted: true,
        status: 'aborted',
        abortedAt: Date.now(),
    });

    io.to(jobId).emit('aborted', { jobId });

    res.json({ ok: true, jobId });
});

app.get('/download/:jobId', (req, res) => {
    const { jobId } = req.params;
    const job = jobs.get(jobId);

    if (!job?.csvPath || !fs.existsSync(job.csvPath)) {
        return res.status(404).send('CSV not found');
    }

    res.setHeader(
        'Content-Disposition',
        `attachment; filename="matches-${jobId}.csv"`
    );
    res.sendFile(job.csvPath);
});

// ---- socket.io ----
io.on('connection', (socket) => {
    socket.on('join', ({ jobId }) => {
        socket.join(jobId);
    });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
    console.log(`UI running on http://localhost:${PORT}`);
});

const fs = require('fs-extra');
const path = require('path');
const express = require('express');
const schedule = require('node-schedule');
const { chromium } = require('playwright');

const TARGET_URL = process.env.TARGET_URL
  || 'https://rewind.lol/user.html?username=Bolto%232012&region=EUW';

const DATA_DIR = path.join(__dirname, 'data');
const CACHE_FILE = path.join(DATA_DIR, 'cache.json');
const USER_AGENT = 'LoL-Rewind-HTML-Bridge/1.0';

fs.ensureDirSync(DATA_DIR);

async function extractFromPage(page) {
  await page.waitForLoadState('networkidle');

  const tables = await page.$$eval('table', tbls => tbls.map(t => {
    const headers = Array.from(t.querySelectorAll('thead tr th')).map(th => th.innerText.trim());
    const rows = Array.from(t.querySelectorAll('tbody tr')).map(tr =>
      Array.from(tr.querySelectorAll('td')).map(td => td.innerText.trim())
    );
    return { headers, rows, id: t.id || null, className: t.className || null };
  }));

  const kvGuess = await page.$$eval('div,li,p', nodes => {
    const out = [];
    for (const n of nodes) {
      const t = (n.innerText || '').trim();
      if (!t) continue;
      const m = t.match(/^([^:\n]{2,40}):\s*(.+)$/);
      if (m) out.push([m[1].trim(), m[2].trim()]);
    }
    return out.slice(0, 300);
  });

  return {
    extractedAt: new Date().toISOString(),
    url: page.url(),
    tables,
    kvGuess
  };
}

async function fetchAndParse() {
  if (/\/get_data\//i.test(TARGET_URL)) throw new Error('Forbidden internal path (/get_data/)');

  const browser = await chromium.launch({ args: ['--no-sandbox'] });
  const page = await browser.newPage({ userAgent: USER_AGENT, viewport: { width: 1280, height: 900 } });
  await page.goto(TARGET_URL, { waitUntil: 'networkidle', timeout: 60000 });

  const parsed = await extractFromPage(page);
  const raw = await page.content();

  await browser.close();

  const cache = { lastUpdated: new Date().toISOString(), url: TARGET_URL, parsed };
  await fs.writeJson(CACHE_FILE, cache, { spaces: 2 });
  await fs.writeFile(path.join(DATA_DIR, 'raw.html'), raw, 'utf8').catch(()=>{});
  return cache;
}

const app = express();

app.get('/health', async (req, res) => {
  const exists = await fs.pathExists(CACHE_FILE);
  if (!exists) return res.json({ ok: true, cached: false, url: TARGET_URL });
  const c = await fs.readJson(CACHE_FILE);
  res.json({ ok: true, cached: true, lastUpdated: c.lastUpdated, url: c.url });
});

app.get('/cache', async (req, res) => {
  const exists = await fs.pathExists(CACHE_FILE);
  if (!exists) return res.status(404).json({ error: 'no cache' });
  res.json(await fs.readJson(CACHE_FILE));
});

app.get('/raw', async (req, res) => {
  const file = path.join(DATA_DIR, 'raw.html');
  if (!await fs.pathExists(file)) return res.status(404).send('no raw');
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.send(await fs.readFile(file, 'utf8'));
});

app.post('/refresh', async (req, res) => {
  try {
    const result = await fetchAndParse();
    res.json({ ok: true, savedAt: result.lastUpdated });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

schedule.scheduleJob('30 3 * * *', async () => {
  try { await fetchAndParse(); } catch (e) { console.error('scheduled refresh failed:', e.message); }
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, async () => {
  console.log('Bridge listening on', PORT);
  try {
    const exists = await fs.pathExists(CACHE_FILE);
    if (!exists) await fetchAndParse();
  } catch (e) {
    console.warn('Initial fetch failed (retry via POST /refresh):', e.message);
  }
});

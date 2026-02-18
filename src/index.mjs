import "dotenv/config";
import { mkdir } from "node:fs/promises";
import { dirname } from "node:path";
import { openDb, hasSeen, markSeen } from "./db.mjs";

const API_BASE = "https://api.kleinanzeigen-agent.de/ads/v1/kleinanzeigen/live/search";
const API_KEY = process.env.KLEINANZEIGEN_API_KEY;
const TELEGRAM_BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN;
const TELEGRAM_CHAT_ID = process.env.TELEGRAM_CHAT_ID;

const SEARCH_TERMS = (process.env.SEARCH_TERMS || "Sony FE 24–70 mm F2.8 GM;Sigma 24-70mm f/2.8 DG")
  .split(";")
  .map((s) => s.trim())
  .filter(Boolean);

const MAX_PRICE_EUR = Number(process.env.MAX_PRICE_EUR || 500);
const PAGE_SIZE = Number(process.env.PAGE_SIZE || 10); // enterprise kann bis 30
const POLL_INTERVAL_MS = Number(process.env.POLL_INTERVAL_MS || 5000); // >= 1 request / 5s
const REQUEST_TIMEOUT_MS = Number(process.env.REQUEST_TIMEOUT_MS || 130000); // live search bis 120s
const DB_PATH = process.env.SQLITE_PATH || "./data/seen_ads.sqlite";

if (!API_KEY) {
  console.error("Missing KLEINANZEIGEN_API_KEY in env");
  process.exit(1);
}
if (!TELEGRAM_BOT_TOKEN || !TELEGRAM_CHAT_ID) {
  console.error("Missing TELEGRAM_BOT_TOKEN or TELEGRAM_CHAT_ID in env");
  process.exit(1);
}
if (!SEARCH_TERMS.length) {
  console.error("Missing SEARCH_TERMS in env");
  process.exit(1);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function parsePriceToEur(priceRaw) {
  if (priceRaw == null) return null;
  const n = Number(String(priceRaw).replace(/[^0-9]/g, ""));
  if (!Number.isFinite(n)) return null;

  // Heuristik: API-Beispiel zeigt "89900" -> 899.00 EUR
  if (n >= 1000) {
    if (n % 100 === 0) return n / 100;
    if (n >= 10000) return n / 100;
  }
  return n;
}

function buildSearchUrl(term) {
  const url = new URL(API_BASE);
  url.searchParams.set("q", term);
  url.searchParams.set("size", String(PAGE_SIZE));
  url.searchParams.set("page", "0");
  url.searchParams.set("maxPrice", String(MAX_PRICE_EUR));
  return url;
}

async function fetchWithTimeout(url, options, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...options, signal: controller.signal });
    return res;
  } finally {
    clearTimeout(timer);
  }
}

async function searchTerm(term) {
  const url = buildSearchUrl(term);
  const res = await fetchWithTimeout(
    url,
    {
      headers: {
        ads_key: API_KEY,
        "Content-Type": "application/json",
      },
    },
    REQUEST_TIMEOUT_MS
  );

  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`Search failed (${res.status}): ${text}`);
  }

  const data = await res.json();
  if (!data?.success) {
    throw new Error(`Search not successful: ${JSON.stringify(data)}`);
  }

  const ads = data?.data?.ads ?? [];
  return ads;
}

async function sendTelegramMessage(message) {
  const url = `https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/sendMessage`;
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      chat_id: TELEGRAM_CHAT_ID,
      text: message,
      disable_web_page_preview: true,
    }),
  });

  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`Telegram send failed (${res.status}): ${text}`);
  }
}

function buildAdUrl(ad) {
  if (ad?.url) return ad.url;
  if (ad?.adid) return `https://www.kleinanzeigen.de/s-anzeige/${ad.adid}`;
  return "";
}

async function processAds(dbCtx, term, ads) {
  for (const ad of ads) {
    const priceEur = parsePriceToEur(ad.price);
    if (priceEur == null || priceEur > MAX_PRICE_EUR) continue;

    const seen = await hasSeen(dbCtx, ad.adid);
    if (seen) continue;

    const url = buildAdUrl(ad);
    const messageLines = [
      `Match gefunden: ${term}`,
      `Titel: ${ad.title ?? ""}`,
      `Preis: ${priceEur} EUR`,
      url ? `Link: ${url}` : "",
      ad.location?.state ? `Ort: ${ad.location.state}` : "",
      ad.upload_date ? `Datum: ${ad.upload_date}` : "",
    ].filter(Boolean);

    await sendTelegramMessage(messageLines.join("\n"));

    await markSeen(dbCtx, {
      adid: ad.adid,
      title: ad.title,
      priceEur,
      url,
    });
  }
}

async function runOnce(dbCtx) {
  for (const term of SEARCH_TERMS) {
    try {
      const ads = await searchTerm(term);
      await processAds(dbCtx, term, ads);
    } catch (err) {
      console.error(`[${term}] ${err?.message ?? err}`);
    }

    // Rate limit: max 1 request / 5s, wir warten zwischen den Terms
    await sleep(POLL_INTERVAL_MS);
  }
}

async function main() {
  await mkdir(dirname(DB_PATH), { recursive: true });
  const dbCtx = await openDb(DB_PATH);

  while (true) {
    await runOnce(dbCtx);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

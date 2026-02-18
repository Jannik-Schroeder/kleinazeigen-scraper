# Kleinanzeigen Live Search Agent

Sucht live nach Begriffen, filtert auf Preis, dedupliziert per SQLite (sql.js, ohne native build) und schickt Matches via Telegram.
API-Zugang basiert auf deinem Developer-Account: https://kleinanzeigen-agent.de/account/developer

## Setup

```bash
npm install
cp .env.example .env
```

Fülle `.env`:
- `KLEINANZEIGEN_API_KEY`
- `TELEGRAM_BOT_TOKEN`
- `TELEGRAM_CHAT_ID`

Optional:
- `SQLITE_PATH` (Default: `./data/seen_ads.sqlite`)
- `SEARCH_TERMS` (Semikolon-getrennt)
- `MAX_PRICE_EUR`
- `PAGE_SIZE`
- `POLL_INTERVAL_MS`
- `REQUEST_TIMEOUT_MS`

## Start

```bash
npm start
```

## Hinweise
- Live-API kann 2–120s dauern. Der Agent wartet auf jede Antwort.
- Rate Limit: 1 Request / 5s. Zwischen den Suchbegriffen wird gewartet.

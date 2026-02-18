import initSqlJs from "sql.js";
import { createRequire } from "node:module";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

const require = createRequire(import.meta.url);

export async function openDb(dbPath) {
  await mkdir(dirname(dbPath), { recursive: true });

  const wasmPath = require.resolve("sql.js/dist/sql-wasm.wasm");
  const SQL = await initSqlJs({
    locateFile: () => wasmPath,
  });

  let db;
  if (existsSync(dbPath)) {
    const fileBuffer = await readFile(dbPath);
    db = new SQL.Database(new Uint8Array(fileBuffer));
  } else {
    db = new SQL.Database();
  }

  db.run(`
    CREATE TABLE IF NOT EXISTS seen_ads (
      adid TEXT PRIMARY KEY,
      title TEXT,
      price_eur REAL,
      url TEXT,
      first_seen_at TEXT
    );
  `);

  async function save() {
    const data = db.export();
    await writeFile(dbPath, Buffer.from(data));
  }

  return { db, save };
}

export async function hasSeen(ctx, adid) {
  const stmt = ctx.db.prepare("SELECT adid FROM seen_ads WHERE adid = ?");
  stmt.bind([adid]);
  const row = stmt.step() ? stmt.getAsObject() : null;
  stmt.free();
  return Boolean(row);
}

export async function markSeen(ctx, ad) {
  ctx.db.run(
    `
      INSERT OR IGNORE INTO seen_ads (adid, title, price_eur, url, first_seen_at)
      VALUES (?, ?, ?, ?, ?)
    `,
    [
      ad.adid,
      ad.title ?? "",
      ad.priceEur ?? null,
      ad.url ?? "",
      new Date().toISOString(),
    ]
  );

  await ctx.save();
}

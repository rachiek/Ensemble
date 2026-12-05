#!/usr/bin/env node
// Convert the Python app's ./data JSON documents into seed.sql for D1.
//
// Usage:
//   node scripts/seed-d1.mjs
//   npx wrangler d1 execute ensemble --local --file=./seed.sql
//   npx wrangler d1 execute ensemble --remote --file=./seed.sql
//
// The output is git-ignored because it contains provider keys and the
// prompt2bot token from data/settings.json.

import { readFile, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const dataDir = join(root, "data");
const documents = ["profile", "wardrobe", "outfit", "chat", "settings"];

const quote = (value) =>
  JSON.stringify(value, null, 0).replace(/'/g, "''");

const proxied = (remote) => `/api/image?u=${encodeURIComponent(remote)}`;

async function load(name) {
  const path = join(dataDir, `${name}.json`);
  if (!existsSync(path)) return null;
  try {
    return JSON.parse(await readFile(path, "utf8"));
  } catch (error) {
    console.warn(`skipping ${name}.json: ${error.message}`);
    return null;
  }
}

const now = Math.floor(Date.now() / 1000);
const statements = [];

for (const name of documents) {
  const value = await load(name);
  if (value === null) continue;

  if (name === "wardrobe" && value && typeof value === "object") {
    for (const item of Object.values(value.items || {})) {
      if (!item || typeof item !== "object") continue;
      if (item.remote_image) item.image = proxied(item.remote_image);
      else if (String(item.image || "").startsWith("/media/")) item.image = "";
    }
  }

  statements.push(
    "INSERT INTO kv (key, value, updated_at) VALUES " +
      `('${name.replace(/'/g, "''")}', '${quote(value)}', ${now}) ` +
      "ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at;",
  );
}

if (!statements.length) {
  console.error(`No documents found in ${dataDir}.`);
  process.exit(1);
}

const target = join(root, "seed.sql");
await writeFile(target, statements.join("\n") + "\n", "utf8");
console.log(`Wrote ${target} with ${statements.length} document(s).`);
console.log("Run: npx wrangler d1 execute ensemble --local --file=./seed.sql");

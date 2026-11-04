// Exchanges ZOHO_GRANT_CODE in .env.local for a refresh token and stores it under the given key.
// Usage: node scripts/zoho-exchange.mjs ZOHO_SETUP_REFRESH_TOKEN   (or ZOHO_REFRESH_TOKEN)
// Never prints secret values.
import { readFileSync, writeFileSync } from "node:fs";

const target = process.argv[2];
if (!/^ZOHO_(SETUP_)?REFRESH_TOKEN$/.test(target ?? "")) throw new Error("Pass ZOHO_SETUP_REFRESH_TOKEN or ZOHO_REFRESH_TOKEN");
let text = readFileSync(".env.local", "utf8");
const env = Object.fromEntries(text.split(/\r?\n/).filter((l) => /^[A-Z_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1).trim()]));
if (!env.ZOHO_GRANT_CODE) throw new Error("ZOHO_GRANT_CODE is empty");

const res = await fetch(`https://accounts.${env.ZOHO_DOMAIN || "zoho.in"}/oauth/v2/token`, {
  method: "POST",
  body: new URLSearchParams({ grant_type: "authorization_code", client_id: env.ZOHO_CLIENT_ID, client_secret: env.ZOHO_CLIENT_SECRET, code: env.ZOHO_GRANT_CODE }),
});
const data = await res.json();
if (!data.refresh_token) throw new Error(`Exchange failed: ${data.error ?? "unknown error"}`);

const set = (k, v) => { text = new RegExp(`^${k}=`, "m").test(text) ? text.replace(new RegExp(`^${k}=.*$`, "m"), `${k}=${v}`) : text.trimEnd() + `\n${k}=${v}\n`; };
set(target, data.refresh_token);
set("ZOHO_GRANT_CODE", "");
writeFileSync(".env.local", text);
console.log(`${target} saved. Scopes granted: ${data.scope}`);

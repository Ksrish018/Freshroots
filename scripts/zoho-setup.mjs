// One-time Zoho setup: creates the placeholder supplier and the products as items, then revokes the setup token.
// Uses ZOHO_SETUP_REFRESH_TOKEN (items + contacts create). Safe to re-run: existing records are reused.
import { readFileSync, writeFileSync } from "node:fs";
import { neon } from "@neondatabase/serverless";

const VENDOR_NAME = "Freshroots Supplier (placeholder)";
let text = readFileSync(".env.local", "utf8");
const env = Object.fromEntries(text.split(/\r?\n/).filter((l) => /^[A-Z_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1).trim()]));
const accounts = `https://accounts.${env.ZOHO_DOMAIN || "zoho.in"}/oauth/v2/token`;
const api = `https://www.zohoapis.${(env.ZOHO_DOMAIN || "zoho.in").replace(/^zoho\./, "")}/inventory/v1`;
if (!env.ZOHO_SETUP_REFRESH_TOKEN) throw new Error("ZOHO_SETUP_REFRESH_TOKEN is empty");

const tok = await (await fetch(accounts, { method: "POST", body: new URLSearchParams({ grant_type: "refresh_token", client_id: env.ZOHO_CLIENT_ID, client_secret: env.ZOHO_CLIENT_SECRET, refresh_token: env.ZOHO_SETUP_REFRESH_TOKEN }) })).json();
if (!tok.access_token) throw new Error(`Token refresh failed: ${tok.error}`);
const headers = { Authorization: `Zoho-oauthtoken ${tok.access_token}` };

async function call(method, path, json) {
  const sep = path.includes("?") ? "&" : "?";
  const res = await fetch(`${api}${path}${sep}organization_id=${env.ZOHO_ORG_ID}`, {
    method, headers: { ...headers, ...(json ? { "content-type": "application/x-www-form-urlencoded" } : {}) },
    body: json ? new URLSearchParams({ JSONString: JSON.stringify(json) }) : undefined,
  });
  const data = await res.json();
  if (data.code !== 0) throw new Error(`${method} ${path}: ${data.message}`);
  return data;
}

// 1. Placeholder supplier
const vendors = (await call("GET", "/contacts?contact_type=vendor&per_page=200")).contacts ?? [];
let vendor = vendors.find((c) => c.contact_name === VENDOR_NAME);
if (!vendor) vendor = (await call("POST", "/contacts", { contact_name: VENDOR_NAME, contact_type: "vendor", company_name: VENDOR_NAME,
  notes: "Placeholder created by the Freshroots Demand Planner. Procurement replaces it with the real supplier when confirming each draft PO." })).contact;
console.log(`Supplier: ${vendor.contact_name} (${vendor.contact_id})`);

// 2. Products as items (SKU field = SKU_ID so purchase orders can be matched back)
const sql = neon(env.DATABASE_URL);
const skus = await sql.query("select sku_id, name, category, perishability from skus order by sku_id");
const existing = new Set(((await call("GET", "/items?per_page=200")).items ?? []).map((i) => String(i.sku)));
let created = 0;
for (const s of skus) {
  if (existing.has(s.sku_id)) continue;
  await call("POST", "/items", {
    name: s.name, sku: s.sku_id, unit: "pcs", product_type: "goods", item_type: "sales_and_purchases",
    rate: 0, purchase_rate: 0, description: `${s.category} · ${s.perishability === "High" ? "perishable" : "non-perishable"}`,
  });
  created++;
}
console.log(`Items: ${created} created, ${skus.length - created} already existed`);

// 3. Save the supplier ID for the app, then revoke the setup token so its create rights disappear.
const set = (k, v) => { text = new RegExp(`^${k}=`, "m").test(text) ? text.replace(new RegExp(`^${k}=.*$`, "m"), `${k}=${v}`) : text.trimEnd() + `\n${k}=${v}\n`; };
set("ZOHO_VENDOR_ID", vendor.contact_id);
const rev = await fetch(`${accounts}/revoke?token=${encodeURIComponent(env.ZOHO_SETUP_REFRESH_TOKEN)}`, { method: "POST" });
set("ZOHO_SETUP_REFRESH_TOKEN", "");
writeFileSync(".env.local", text);
console.log(`Setup token revoked (HTTP ${rev.status}) and removed from .env.local`);

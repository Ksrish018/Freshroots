// Creates the schema in Neon and seeds it from the case CSVs (one level up from the app folder).
// Usage: node scripts/setup-db.mjs [--reset]
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { neon } from "@neondatabase/serverless";

const env = Object.fromEntries(
  readFileSync(resolve(".env.local"), "utf8")
    .split(/\r?\n/)
    .filter((l) => /^[A-Z_]+=/.test(l))
    .map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1).trim()])
);
const sql = neon(env.DATABASE_URL_UNPOOLED || env.DATABASE_URL);
import { existsSync } from "node:fs";
const DATA_DIR = existsSync(resolve("data", "sku_master.csv")) ? resolve("data") : resolve("..");

function csv(name) {
  const [head, ...rows] = readFileSync(resolve(DATA_DIR, name), "utf8").trim().split(/\r?\n/);
  const cols = head.split(",");
  return rows.filter(Boolean).map((r) => Object.fromEntries(r.split(",").map((v, i) => [cols[i], v.trim()])));
}

async function insertMany(table, cols, rows) {
  if (!rows.length) return;
  const params = [];
  const values = rows.map((r) => `(${r.map((v) => { params.push(v); return `$${params.length}`; }).join(",")})`);
  await sql.query(`insert into ${table} (${cols.join(",")}) values ${values.join(",")} on conflict do nothing`, params);
}

const SCHEMA = `
create table if not exists distributors (distributor_id text primary key, name text, region text, status text);
create table if not exists skus (sku_id text primary key, name text not null, category text, perishability text,
  std_qty integer, uom text, distributor_id text);
create table if not exists weekly_sales (sku_id text, week text, units integer, primary key (sku_id, week));
create table if not exists inventory (sku_id text, location text, units integer, as_of date, primary key (sku_id, location));
create table if not exists festival_months (year_month text primary key, is_festival boolean not null);
create table if not exists runs (id serial primary key, started_at timestamptz default now(), finished_at timestamptz,
  trigger text, status text, snapshot_date date, data_check jsonb, summary jsonb, warnings jsonb);
create unique index if not exists one_running_run on runs ((status)) where status = 'running';
create table if not exists flags (id serial primary key, run_id integer references runs(id) on delete cascade,
  sku_id text, decision text, urgent boolean default false, qty integer default 0, cover_before numeric,
  cover_after numeric, high_demand boolean default false, hold boolean default false, conflict boolean default false,
  notes jsonb, reason text, reason_source text, facts jsonb, trace jsonb);
create index if not exists flags_run on flags (run_id);
create table if not exists decisions (id serial primary key, flag_id integer unique references flags(id) on delete cascade,
  action text, final_qty integer, reason text, decided_at timestamptz default now());
create table if not exists pending_orders (id serial primary key, sku_id text, qty integer, status text,
  flag_id integer, approved_at timestamptz default now(), placed_at timestamptz, received_at timestamptz);
create table if not exists loss_records (id serial primary key, month text, sku_id text, type text,
  amount_inr numeric, cause text, note text, created_at timestamptz default now());
create table if not exists loss_baselines (sku_id text, type text, monthly_inr numeric, primary key (sku_id, type));
create table if not exists kill_switches (id serial primary key, sku_id text, type text, reason text,
  active boolean default true, created_at timestamptz default now(), resolved_at timestamptz, resolve_reason text);
create table if not exists ai_summaries (id serial primary key, month text, body text, n_reasons integer,
  created_at timestamptz default now());
`;

if (process.argv.includes("--reset")) {
  await sql.query(`drop table if exists ai_summaries, kill_switches, loss_baselines, loss_records, pending_orders,
    decisions, flags, runs, festival_months, inventory, weekly_sales, skus, distributors cascade`);
  console.log("Dropped existing tables");
}
for (const stmt of SCHEMA.split(";").map((s) => s.trim()).filter(Boolean)) await sql.query(stmt);

await insertMany("distributors", ["distributor_id", "name", "region", "status"],
  csv("distributor_master.csv").map((r) => [r.Distributor_ID, r.Distributor_Name, r.Region, r.Status]));
await insertMany("skus", ["sku_id", "name", "category", "perishability", "std_qty", "uom", "distributor_id"],
  csv("sku_master.csv").map((r) => [r.SKU_ID, r.SKU_Name, r.Category, r.Perishability, Number(r.Standard_Reorder_Qty), r.Unit_of_Measure, r.Distributor_ID]));
await insertMany("weekly_sales", ["sku_id", "week", "units"],
  csv("weekly_sales.csv").map((r) => [r.SKU_ID, r.Week, Number(r.Units_Sold)]));
await insertMany("inventory", ["sku_id", "location", "units", "as_of"],
  csv("current_inventory.csv").map((r) => [r.SKU_ID, r.Location, Number(r.Units_On_Hand), r.As_Of_Date]));
await insertMany("festival_months", ["year_month", "is_festival"],
  csv("calendar.csv").map((r) => [r.Year_Month, r.Is_Festival_Month.toUpperCase() === "TRUE"]));

for (const t of ["distributors", "skus", "weekly_sales", "inventory", "festival_months"]) {
  const [{ n }] = await sql.query(`select count(*)::int as n from ${t}`);
  console.log(`${t}: ${n} rows`);
}

// Zoho Inventory. The app reads open purchase orders (Loop 1) and creates DRAFT purchase orders when the
// planner approves an order. It never issues, edits, approves or deletes anything in Zoho — procurement does that.
let cached: { token: string; expires: number } | null = null;
let itemCache: { at: number; bySku: Record<string, string> } | null = null;
let vendorCache: string | null = null;

const VENDOR_NAME = "Freshroots Supplier (placeholder)";
const domain = () => process.env.ZOHO_DOMAIN || "zoho.in";
const apiBase = () => `https://www.zohoapis.${domain().replace(/^zoho\./, "")}/inventory/v1`;
export const zohoPoUrl = (id: string) => `https://inventory.${domain()}/app/${process.env.ZOHO_ORG_ID}#/purchaseorders/${id}`;

async function accessToken(): Promise<string> {
  if (cached && cached.expires > Date.now() + 60_000) return cached.token;
  const body = new URLSearchParams({
    grant_type: "refresh_token",
    client_id: process.env.ZOHO_CLIENT_ID ?? "",
    client_secret: process.env.ZOHO_CLIENT_SECRET ?? "",
    refresh_token: process.env.ZOHO_REFRESH_TOKEN ?? "",
  });
  const res = await fetch(`https://accounts.${domain()}/oauth/v2/token`, { method: "POST", body });
  const data = await res.json();
  if (!data.access_token) throw new Error(data.error ?? "token refresh failed");
  cached = { token: data.access_token, expires: Date.now() + (data.expires_in ?? 3600) * 1000 };
  return cached.token;
}

async function call(method: "GET" | "POST", path: string, json?: unknown) {
  const token = await accessToken();
  const sep = path.includes("?") ? "&" : "?";
  const res = await fetch(`${apiBase()}${path}${sep}organization_id=${process.env.ZOHO_ORG_ID}`, {
    method,
    headers: { Authorization: `Zoho-oauthtoken ${token}`, ...(json ? { "content-type": "application/x-www-form-urlencoded" } : {}) },
    body: json ? new URLSearchParams({ JSONString: JSON.stringify(json) }) : undefined,
    signal: AbortSignal.timeout(10000),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || (data.code !== undefined && data.code !== 0)) throw new Error(data.message ? `Zoho: ${data.message}` : `Zoho ${res.status}`);
  return data;
}
const get = (path: string) => call("GET", path);

export interface ZohoResult {
  ok: boolean;
  bySku: Record<string, number>;
  poCount: number;
  unmatched: string[];
  error?: string;
}

export async function openPurchaseOrders(knownSkus: string[]): Promise<ZohoResult> {
  if (!process.env.ZOHO_REFRESH_TOKEN) return { ok: false, bySku: {}, poCount: 0, unmatched: [], error: "Zoho not configured" };
  try {
    // Zoho rejects filter_by=Status.Open for purchase orders, so read recent POs and keep the issued/open ones.
    const list = await get("/purchaseorders?per_page=200&sort_column=date&sort_order=D");
    const OPEN = new Set(["open", "issued", "partially_received"]);
    const pos: { purchaseorder_id: string }[] = (list.purchaseorders ?? []).filter((p: { status: string }) => OPEN.has(String(p.status)));
    const bySku: Record<string, number> = {};
    const unmatched = new Set<string>();
    const known = new Set(knownSkus);
    for (const po of pos.slice(0, 50)) {
      const detail = await get(`/purchaseorders/${po.purchaseorder_id}`);
      for (const line of detail.purchaseorder?.line_items ?? []) {
        const sku = String(line.sku ?? "").trim();
        const open = Number(line.quantity ?? 0) - Number(line.quantity_received ?? 0);
        if (open <= 0) continue;
        if (known.has(sku)) bySku[sku] = (bySku[sku] ?? 0) + open;
        else unmatched.add(sku || String(line.name ?? "unknown item")); // EC-38
      }
    }
    return { ok: true, bySku, poCount: pos.length, unmatched: [...unmatched] };
  } catch (e) {
    return { ok: false, bySku: {}, poCount: 0, unmatched: [], error: e instanceof Error ? e.message : "Zoho error" }; // EC-37
  }
}

async function itemIdForSku(sku: string): Promise<string | null> {
  if (!itemCache || Date.now() - itemCache.at > 10 * 60_000) {
    const data = await get("/items?per_page=200");
    const bySku: Record<string, string> = {};
    for (const it of data.items ?? []) if (it.sku) bySku[String(it.sku).trim()] = String(it.item_id);
    itemCache = { at: Date.now(), bySku };
  }
  return itemCache.bySku[sku] ?? null;
}

async function vendorId(): Promise<string | null> {
  if (process.env.ZOHO_VENDOR_ID) return process.env.ZOHO_VENDOR_ID;
  if (vendorCache) return vendorCache;
  const data = await get(`/contacts?contact_type=vendor&per_page=200`);
  const v = (data.contacts ?? []).find((c: { contact_name: string }) => c.contact_name === VENDOR_NAME);
  vendorCache = v ? String(v.contact_id) : null;
  return vendorCache;
}

export interface DraftResult { ok: boolean; id?: string; number?: string; error?: string }

// Creates one draft PO per approved order. The reference number makes it safe to retry (EC-56).
export async function createDraftPO(orderId: number, sku: string, qty: number, note: string): Promise<DraftResult> {
  if (!process.env.ZOHO_REFRESH_TOKEN) return { ok: false, error: "Zoho isn't connected." };
  const reference = `FR-ORDER-${orderId}`;
  try {
    const existing = await get(`/purchaseorders?reference_number=${encodeURIComponent(reference)}`);
    const found = (existing.purchaseorders ?? []).find((p: { reference_number: string }) => p.reference_number === reference);
    if (found) return { ok: true, id: String(found.purchaseorder_id), number: String(found.purchaseorder_number) };

    const item = await itemIdForSku(sku);
    if (!item) return { ok: false, error: `${sku} isn't set up as an item in Zoho.` }; // EC-54
    const vendor = await vendorId();
    if (!vendor) return { ok: false, error: `The supplier "${VENDOR_NAME}" doesn't exist in Zoho.` }; // EC-55

    const data = await call("POST", "/purchaseorders", {
      vendor_id: vendor,
      reference_number: reference,
      date: new Date().toISOString().slice(0, 10),
      notes: note,
      line_items: [{ item_id: item, quantity: qty }],
    });
    const po = data.purchaseorder;
    return { ok: true, id: String(po.purchaseorder_id), number: String(po.purchaseorder_number) };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Zoho error" }; // EC-53
  }
}

// Reads the current state of a draft PO the app created, so the app's order status follows Zoho (EC-57, 58, 59).
export async function poStatus(id: string): Promise<{ status: string; qty: number | null; missing: boolean } | null> {
  try {
    const data = await get(`/purchaseorders/${id}`);
    const po = data.purchaseorder;
    const qty = (po.line_items ?? []).reduce((a: number, l: { quantity: number }) => a + Number(l.quantity ?? 0), 0);
    return { status: String(po.status ?? "draft"), qty: qty || null, missing: false };
  } catch (e) {
    const msg = e instanceof Error ? e.message : "";
    if (/404|does not exist|not found|invalid/i.test(msg)) return { status: "deleted", qty: null, missing: true };
    return null; // Zoho unreachable — leave the order as it is
  }
}

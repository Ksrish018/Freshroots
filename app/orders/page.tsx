import Link from "next/link";
import { q } from "@/lib/db";
import { latestRun, flagsForRun } from "@/lib/queries";
import { OrderActions } from "@/components/forms";
import { zohoPoUrl } from "@/lib/zoho";
import { Card, Empty, PageHero, SectionTitle, Tag, fmtDateTime } from "@/components/ui";

export const dynamic = "force-dynamic";

type Order = { id: number; sku_id: string; name: string; qty: number; status: string; approved_at: string; placed_at: string | null; received_at: string | null; late: boolean; zoho_po_id: string | null; zoho_po_number: string | null; zoho_status: string | null; zoho_error: string | null; updated_by: string | null };

export default async function Orders() {
  const [orders, run] = await Promise.all([
    q<Order>(`select o.*, s.name, (o.status = 'approved' and o.approved_at < now() - interval '2 days') as late
                from pending_orders o join skus s on s.sku_id = o.sku_id order by
                case o.status when 'approved' then 1 when 'placed' then 2 when 'received' then 3 else 4 end, o.approved_at desc limit 60`),
    latestRun(),
  ]);
  const holds = run ? (await flagsForRun(run.id)).filter((f) => f.hold) : [];
  const zohoWarning = run?.warnings?.find((w) => w.ec === "EC-37");
  const open = orders.filter((o) => o.status === "approved" || o.status === "placed");

  return (
    <>
      <PageHero eyebrow="Procurement" title={<>{open.length} order{open.length === 1 ? "" : "s"} in progress.<br /><span className="text-stone-400">Check each draft PO in Zoho and issue it.</span></>}
        sub="When the demand planner approves an order, a draft purchase order is created in Zoho. Procurement checks the supplier and price, then issues it in Zoho. The app follows each PO's status, so stock on the way is counted once and nothing is ordered twice." />
      <div className="mx-auto max-w-7xl space-y-8 px-4 py-8 sm:px-6">
        <div className="grid gap-3 md:grid-cols-3">
          <Card className="p-4"><p className="text-xs text-muted">Zoho connection</p><p className="mt-1 font-medium">{zohoWarning ? "Not reachable" : "Connected · creates draft POs only"}</p><p className="text-xs text-muted">{zohoWarning ? zohoWarning.message : `${run?.summary?.zoho_pos ?? 0} open purchase order(s) found in the last run`}</p></Card>
          <Card className="p-4"><p className="text-xs text-muted">Pre-order holds</p><p className="mt-1 font-medium">{holds.length ? `${holds.length} on hold` : "None"}</p><p className="text-xs text-muted">Large orders (500 units or more, standing in for the ₹5 lakh rule) are held if last week's demand fell by more than 15%.</p></Card>
          <Card className="p-4"><p className="text-xs text-muted">Late orders</p><p className="mt-1 font-medium">{orders.filter((o) => o.late).length || "None"}</p><p className="text-xs text-muted">Approved but not placed within 2 days</p></Card>
        </div>

        {holds.length > 0 && (
          <Card className="border-amber-300 p-5">
            <SectionTitle title="On hold for a same-day review" sub="The demand planner and the procurement head decide together. The order is held, not cancelled." />
            <ul className="space-y-2 text-sm">{holds.map((h) => <li key={h.id}><Link href={`/sku/${h.sku_id}`} className="font-medium underline">{h.name}</Link> · {h.qty} units · {h.notes.join(" ")}</li>)}</ul>
          </Card>
        )}

        <section>
          <SectionTitle title="Orders" sub="Created from items approved in the review queue" />
          {orders.length === 0 ? <Empty title="No approved orders yet">Approve items in the <Link href="/review" className="underline">review queue</Link> and they will appear here.</Empty> : (
            <Card className="overflow-x-auto">
              <table className="w-full min-w-[760px] text-sm">
                <thead className="border-b border-line text-left text-xs text-muted"><tr><th className="p-3">Product</th><th className="p-3 text-right">Units</th><th className="p-3">Status</th><th className="p-3">Zoho PO</th><th className="p-3">Last update</th><th className="p-3"></th></tr></thead>
                <tbody className="divide-y divide-line">
                  {orders.map((o) => (
                    <tr key={o.id}>
                      <td className="p-3"><Link href={`/sku/${o.sku_id}`} className="hover:underline">{o.name.replace("Freshroots ", "")}</Link> <span className="text-xs text-muted">{o.sku_id}</span></td>
                      <td className="num p-3 text-right font-medium">{o.qty}</td>
                      <td className="p-3"><Tag tone={o.late ? "urgent" : o.status === "received" ? "neutral" : "warn"}>{o.late ? "approved, late" : o.status}</Tag></td>
                      <td className="p-3 text-xs">{o.zoho_po_id ? <a href={zohoPoUrl(o.zoho_po_id)} target="_blank" rel="noreferrer" className="font-medium underline">{o.zoho_po_number}</a> : o.zoho_error ? <span className="text-urgent" title={o.zoho_error}>Not created</span> : <span className="text-muted">–</span>}
                        {o.zoho_status && <span className="block text-muted">{o.zoho_status.replace(/_/g, " ")} in Zoho</span>}
                        {o.zoho_error && !o.zoho_po_id && <span className="block max-w-56 text-muted">{o.zoho_error}</span>}</td>
                      <td className="p-3 text-xs text-muted">{fmtDateTime(o.received_at ?? o.placed_at ?? o.approved_at)}{o.updated_by && <span className="block">by {o.updated_by}</span>}</td>
                      <td className="p-3 text-right">
                        <OrderActions id={o.id} status={o.status} poId={o.zoho_po_id} poError={o.zoho_error} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>
          )}
        </section>
      </div>
    </>
  );
}

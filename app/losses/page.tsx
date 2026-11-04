import { q } from "@/lib/db";
import { activeKillSwitches } from "@/lib/queries";
import { Card, PageHero, SectionTitle, Tag, fmtDateTime, inr } from "@/components/ui";
import { LossForm, BaselineForm, ResumeForm, SummaryButton } from "@/components/forms";

export const dynamic = "force-dynamic";

const CAUSE_LABEL: Record<string, string> = {
  wrong_flag: "Wrong suggestion", planner_override: "Changed by the planner", procurement_late: "Procurement late", supplier_late: "Supplier late", market_event: "Market event",
};

export default async function Losses() {
  const [skus, kills, records, baselines, summaries, monthly] = await Promise.all([
    q<{ sku_id: string; name: string }>("select sku_id, name from skus order by sku_id"),
    activeKillSwitches(),
    q<{ id: number; month: string; sku_id: string; type: string; amount_inr: string; cause: string; note: string | null; recorded_by: string | null }>("select * from loss_records order by created_at desc limit 40"),
    q<{ sku_id: string; type: string; monthly_inr: string }>("select * from loss_baselines order by sku_id, type"),
    q<{ id: number; month: string; body: string; n_reasons: number; created_at: string }>("select * from ai_summaries order by created_at desc limit 3"),
    q<{ month: string; lost: string; wo: string; wrong: string }>(`select month,
        coalesce(sum(amount_inr) filter (where type='lost_sales'),0) as lost, coalesce(sum(amount_inr) filter (where type='write_off'),0) as wo,
        coalesce(sum(amount_inr) filter (where cause='wrong_flag'),0) as wrong from loss_records group by month order by month desc limit 6`),
  ]);

  return (
    <>
      <PageHero eyebrow="Loop 3 · monthly loss review" title={<>Real losses decide,<br /><span className="text-stone-400">not the tool's own numbers.</span></>}
        sub="Each month, the operations analyst records stockouts and write-offs along with their cause. Only losses caused by a wrong suggestion count. If they rise above a product's baseline, the kill switch pauses that product and the demand planner plans it by hand." />
      <div className="mx-auto max-w-7xl space-y-8 px-4 py-8 sm:px-6">
        <Card className={`p-5 ${kills.length ? "border-urgent/40" : ""}`}>
          <SectionTitle title={kills.length ? `⛔ ${kills.length} kill switch${kills.length > 1 ? "es are" : " is"} active` : "No kill switch is active"}
            sub={kills.length ? "These products are on the demand planner's manual list. Once the rules have been fixed, resume them with a reason." : "Every product is being planned by the rules."} />
          <ul className="space-y-4">
            {kills.map((k) => (
              <li key={k.id} className="rounded-sm bg-red-50/60 p-4">
                <p className="font-medium">{k.name} <span className="text-xs text-muted">{k.sku_id}</span></p>
                <p className="text-sm text-ink-2">{k.reason}</p>
                <p className="text-xs text-muted">Since {fmtDateTime(k.created_at)}</p>
                <ResumeForm id={k.id} />
              </li>
            ))}
          </ul>
        </Card>

        <div className="grid gap-6 lg:grid-cols-2">
          <Card className="p-5">
            <SectionTitle title="Record a loss" sub="One entry per product, loss type and cause" />
            <LossForm skus={skus} />
          </Card>
          <Card className="p-5">
            <SectionTitle title="Baselines" sub="Each product's typical monthly loss before go-live. If no baseline is set, it counts as ₹0, so any loss from a wrong suggestion will trigger the kill switch." />
            <BaselineForm skus={skus} />
            {baselines.length > 0 && (
              <ul className="mt-4 divide-y divide-line text-sm">
                {baselines.map((b) => <li key={b.sku_id + b.type} className="flex justify-between py-1.5"><span>{b.sku_id} · {b.type === "lost_sales" ? "lost sales" : "write-offs"}</span><span className="num">{inr(Number(b.monthly_inr))}</span></li>)}
              </ul>
            )}
          </Card>
        </div>

        <div className="grid gap-6 lg:grid-cols-[1fr_1.3fr]">
          <Card className="p-5">
            <SectionTitle title="By month" />
            {monthly.length === 0 ? <p className="text-sm text-muted">No losses recorded yet.</p> : (
              <table className="w-full text-sm">
                <thead className="text-left text-xs text-muted"><tr><th className="py-1">Month</th><th className="text-right">Lost sales</th><th className="text-right">Write-offs</th><th className="text-right">Wrong suggestion</th></tr></thead>
                <tbody className="divide-y divide-line">{monthly.map((m) => (
                  <tr key={m.month}><td className="py-1.5">{m.month}</td><td className="num text-right">{inr(Number(m.lost))}</td><td className="num text-right">{inr(Number(m.wo))}</td><td className="num text-right font-medium text-urgent">{inr(Number(m.wrong))}</td></tr>
                ))}</tbody>
              </table>
            )}
          </Card>
          <Card className="p-5">
            <SectionTitle title="Recorded losses" />
            {records.length === 0 ? <p className="text-sm text-muted">Nothing recorded yet.</p> : (
              <ul className="divide-y divide-line text-sm">
                {records.map((r) => (
                  <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                    <span>{r.month} · {r.sku_id} · {r.type === "lost_sales" ? "lost sales" : "write-off"} {r.note && <span className="text-muted">· {r.note}</span>}{r.recorded_by && <span className="text-muted"> · by {r.recorded_by}</span>}</span>
                    <span className="flex items-center gap-2"><Tag tone={r.cause === "wrong_flag" ? "urgent" : "neutral"}>{CAUSE_LABEL[r.cause]}</Tag><span className="num font-medium">{inr(Number(r.amount_inr))}</span></span>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>

        <Card className="p-5">
          <SectionTitle title="Why the planner changed suggestions" sub="A monthly AI summary of change and rejection reasons, turned into suggested rule updates. Only the demand planner can approve a rule change." right={<SummaryButton />} />
          {summaries.length === 0 ? <p className="text-sm text-muted">No summary yet. At least 3 change or rejection reasons from the last month are needed.</p> : summaries.map((s) => (
            <div key={s.id} className="mt-3 rounded-sm bg-stone-50 p-4">
              <p className="mb-2 text-xs text-muted">{s.month} · based on {s.n_reasons} reasons · {fmtDateTime(s.created_at)} <Tag tone="ai">AI suggestion</Tag></p>
              <div className="whitespace-pre-line text-sm leading-relaxed">{s.body}</div>
            </div>
          ))}
        </Card>
      </div>
    </>
  );
}

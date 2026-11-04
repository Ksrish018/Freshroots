import { recentRuns, latestRun, flagsForRun, festivalMap } from "@/lib/queries";
import { RULES } from "@/lib/engine";
import { Card, PageHero, SectionTitle, Tag, fmtDate, fmtDateTime } from "@/components/ui";

export const dynamic = "force-dynamic";

const GAPS = [
  ["Supplier lead times", "These aren't in the data yet, so urgency is based on weeks of stock (under 2 weeks is urgent). The demand planner can provide lead times for each product."],
  ["Unit costs", "These aren't in the data, so the ₹5 lakh pre-order rule can't be valued. For now, orders of 500 units or more get the check."],
  ["Distributor-level sales", "Sales are recorded per product only, so the pre-order check looks at each product's own demand rather than the top 50 distributors."],
  ["Length of history", "There are only 16 weeks of data, so there is no \"same month last year\". The loss review compares against a baseline set for each product."],
  ["Festival uplift", "Only 4 of the 15 products actually sold more in October. The flat 25% uplift is part of the planning rules and is kept as it is, but watch for over-ordering."],
];

export default async function DataHealth() {
  const [runs, run, fest] = await Promise.all([recentRuns(), latestRun(), festivalMap()]);
  const flags = run ? await flagsForRun(run.id) : [];
  const ecCounts: Record<string, number> = {};
  for (const f of flags) for (const e of f.facts.edge_cases ?? []) ecCounts[e] = (ecCounts[e] ?? 0) + 1;
  const years = [...new Set(Object.keys(fest).map((k) => k.slice(0, 4)))].sort();

  return (
    <>
      <PageHero eyebrow="Data health" title={<>Check the data<br /><span className="text-stone-400">before trusting the suggestions.</span></>}
        sub="Every run starts with a data check. If it fails, the run stops and the demand planner plans by hand, because a wrong suggestion based on bad data is worse than none." />
      <div className="mx-auto max-w-7xl space-y-8 px-4 py-8 sm:px-6">
        {run && (
          <Card className="p-5">
            <SectionTitle title={`Latest data check · run #${run.id}`} sub={`Snapshot: ${fmtDate(run.snapshot_date)} · sales up to ${run.data_check?.lastSalesWeek ?? "–"} · ${run.data_check?.skuFailures ?? 0} product(s) failed their own check`}
              right={<Tag tone={run.data_check?.ok ? "neutral" : "urgent"}>{run.data_check?.ok ? "✓ Passed" : "✕ Stopped as a precaution"}</Tag>} />
            <ul className="space-y-1.5 text-sm">
              {[...(run.data_check?.issues ?? []), ...(run.warnings ?? [])].map((i, k) => <li key={k}><Tag tone="warn">{i.ec}</Tag> {i.message}</li>)}
              {!(run.data_check?.issues?.length || run.warnings?.length) && <li className="text-muted">No issues found.</li>}
            </ul>
            {Object.keys(ecCounts).length > 0 && (
              <div className="mt-4 flex flex-wrap gap-2 text-xs">
                <span className="text-muted">Special cases handled in this run:</span>
                {Object.entries(ecCounts).sort().map(([e, n]) => <Tag key={e}>{e} × {n}</Tag>)}
              </div>
            )}
          </Card>
        )}

        <div className="grid gap-6 lg:grid-cols-2">
          <Card className="p-5">
            <SectionTitle title="Rule settings" sub={`Planning rules, ${RULES.version}. These are read-only here; changes need the demand planner's approval.`} />
            <dl className="grid grid-cols-2 gap-x-6 gap-y-2 text-sm">
              {[
                ["High demand", `Last 4 weeks more than ${Math.round((RULES.highDemandRatio - 1) * 100)}% above expected → order ${RULES.highDemandMultiplier}×`],
                ["Festival uplift", `+${Math.round((RULES.festivalUplift - 1) * 100)}% in festival months`],
                ["Normal limits", `${RULES.normal.min}–${RULES.normal.max} weeks of stock`],
                ["Perishable limits", `${RULES.perishable.min}–${RULES.perishable.max} weeks of stock`],
                ["History", `${RULES.historyWeeks} weeks (at least ${RULES.minUsableWeeks} usable)`],
                ["Unusual weeks", `Below ${RULES.lowWeekFactor * 100}% or above ${RULES.spikeFactor}× the median are left out`],
                ["Urgent", `Under ${RULES.urgentWeeks} weeks of stock`],
                ["Pre-order check", `${RULES.largeOrderUnits}+ units and a drop of over ${Math.round((1 - RULES.demandDropHold) * 100)}% → hold`],
                ["Precaution stop", `More than ${RULES.safetyStopShare * 100}% of products fail the data check`],
                ["Schedule", "Monday and Thursday, 7:00 am IST"],
              ].map(([k, v]) => <div key={k} className="contents"><dt className="text-muted">{k}</dt><dd>{v}</dd></div>)}
            </dl>
          </Card>
          <Card className="p-5">
            <SectionTitle title="Festival calendar" sub="Orange marks a festival month (+25%)" />
            {years.map((y) => (
              <div key={y} className="mb-2 flex items-center gap-1">
                <span className="w-12 text-xs text-muted">{y}</span>
                {Array.from({ length: 12 }, (_, i) => {
                  const k = `${y}-${String(i + 1).padStart(2, "0")}`;
                  return <span key={k} title={k} className={`flex h-7 flex-1 items-center justify-center rounded-sm text-[10px] ${fest[k] ? "bg-accent text-white" : "bg-stone-100 text-muted"}`}>{new Date(2000, i, 1).toLocaleString("en", { month: "short" })[0]}</span>;
                })}
              </div>
            ))}
            <p className="mt-2 text-xs text-muted">Months beyond the calendar use the same month from the previous year.</p>
          </Card>
        </div>

        <Card className="p-5">
          <SectionTitle title="Known data gaps" sub="What this prototype doesn't know yet, and how it works around it" />
          <dl className="grid gap-4 md:grid-cols-2">{GAPS.map(([t, d]) => <div key={t}><dt className="font-medium">{t}</dt><dd className="text-sm text-muted">{d}</dd></div>)}</dl>
        </Card>

        <Card className="overflow-x-auto">
          <div className="p-5 pb-0"><SectionTitle title="Run history" /></div>
          <table className="w-full min-w-[640px] text-sm">
            <thead className="border-b border-line text-left text-xs text-muted"><tr><th className="p-3">Run</th><th className="p-3">Started</th><th className="p-3">Trigger</th><th className="p-3">Status</th><th className="p-3">Result</th></tr></thead>
            <tbody className="divide-y divide-line">{runs.map((r) => (
              <tr key={r.id}><td className="p-3">#{r.id}</td><td className="p-3">{fmtDateTime(r.started_at)}</td><td className="p-3">{r.trigger}</td>
                <td className="p-3"><Tag tone={r.status === "done" ? "neutral" : "urgent"}>{r.status}</Tag></td>
                <td className="p-3 text-xs text-muted">{r.summary ? `${r.summary.reorder} to reorder · ${r.summary.pause} to pause · ${r.summary.watch} to watch · ${r.summary.needs} for the planner` : r.warnings?.[0]?.message ?? r.data_check?.issues?.[0]?.message ?? "–"}</td></tr>
            ))}</tbody>
          </table>
        </Card>
      </div>
    </>
  );
}

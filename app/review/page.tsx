import Link from "next/link";
import { latestRun, flagsForRun, type FlagRow } from "@/lib/queries";
import { Badge, Card, DECISION_META, Empty, PageHero, Tag, weeks } from "@/components/ui";
import { DecideForm } from "@/components/forms";

export const dynamic = "force-dynamic";

const FILTERS = ["ALL", "REORDER", "NEEDS_PLANNER", "PAUSE", "WATCH", "OK", "DECIDED"] as const;

function FlagCard({ f, runId }: { f: FlagRow; runId: number }) {
  const decided = !!f.d_action;
  return (
    <Card className={`lift p-5 ${f.urgent && !decided ? "border-l-4 border-l-urgent" : ""}`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <Badge decision={f.decision} />
            {f.urgent && <Tag tone="urgent">Urgent: under 2 weeks of stock</Tag>}
            {f.hold && <Tag tone="warn">On hold: demand dropped</Tag>}
            {f.conflict && <Tag tone="warn">Conflicting signals</Tag>}
            {f.high_demand && <Tag>High demand</Tag>}
            {f.perishability !== "Low" && <Tag>Perishable</Tag>}
          </div>
          <Link href={`/sku/${f.sku_id}`} className="tight mt-2 block text-xl font-medium hover:text-accent-ink">{f.name.replace("Freshroots ", "")}</Link>
          <p className="text-xs text-muted">{f.sku_id} · {f.category}</p>
        </div>
        <div className="flex gap-6 text-right">
          <div><p className="text-xs text-muted">Stock now</p><p className="num tight text-2xl font-medium">{weeks(f.cover_before)}<span className="text-sm text-muted"> weeks</span></p></div>
          {f.cover_after !== null && <div><p className="text-xs text-muted">After order</p><p className="num tight text-2xl font-medium" style={{ color: DECISION_META[f.decision].color }}>{weeks(f.cover_after)}<span className="text-sm text-muted"> weeks</span></p></div>}
          {f.qty > 0 && <div><p className="text-xs text-muted">Suggested</p><p className="num tight text-2xl font-medium">{f.qty}<span className="text-sm text-muted"> units</span></p></div>}
        </div>
      </div>
      <p className="mt-3 text-[15px] leading-relaxed text-ink-2">
        {f.reason}
        <span className="ml-2 align-middle">{f.reason_source === "ai" ? <Tag tone="ai">Written by AI, figures checked</Tag> : <Tag>Standard explanation</Tag>}</span>
      </p>
      {f.notes.length > 0 && <ul className="mt-2 space-y-0.5 text-sm text-amber-800">{f.notes.map((n, i) => <li key={i}>• {n}</li>)}</ul>}
      <div className="mt-4 border-t border-line pt-4">
        {decided ? (
          <p className="text-sm"><span className="font-medium">{f.d_action === "approve" ? "✓ Approved" : f.d_action === "change" ? "✎ Changed" : "✕ Rejected"}</span>
            {f.d_qty ? ` · ${f.d_qty} units` : ""}{f.d_reason ? ` · “${f.d_reason}”` : ""}{f.d_by ? <span className="text-muted"> · by {f.d_by}</span> : null}</p>
        ) : f.decision === "OK" ? (
          <p className="text-sm text-muted">No action is needed.</p>
        ) : (
          <DecideForm flagId={f.id} qty={f.qty || f.std_qty} decision={f.decision} older={f.run_id !== runId} />
        )}
      </div>
    </Card>
  );
}

export default async function Review({ searchParams }: { searchParams: Promise<{ f?: string }> }) {
  const run = await latestRun();
  if (!run) return <div className="mx-auto max-w-7xl px-4 py-10"><Empty title="No run yet">Please run the rules from the Overview page.</Empty></div>;
  const filter = ((await searchParams).f ?? "ALL").toUpperCase();
  const flags = await flagsForRun(run.id);
  const counts = Object.fromEntries(FILTERS.map((k) => [k, k === "ALL" ? flags.filter((f) => f.decision !== "OK").length : k === "DECIDED" ? flags.filter((f) => f.d_action).length : flags.filter((f) => f.decision === k).length]));
  const shown = flags.filter((f) => filter === "ALL" ? f.decision !== "OK" : filter === "DECIDED" ? !!f.d_action : f.decision === filter);
  const open = flags.filter((f) => f.decision !== "OK" && !f.d_action).length;

  return (
    <>
      <PageHero eyebrow={`Review queue · run #${run.id}`} title={<>{open} item{open === 1 ? " is" : "s are"} waiting for review.<br /><span className="text-stone-400">You decide. The system only suggests.</span></>}
        sub="Approve each suggestion, change its quantity or reject it. Please add a short reason when you change or reject one, as these reasons feed the monthly rule review." />
      <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6">
        <div className="mb-6 flex flex-wrap gap-2">
          {FILTERS.map((k) => (
            <Link key={k} href={k === "ALL" ? "/review" : `/review?f=${k}`}
              className={`rounded-sm border px-3 py-1.5 text-sm ${filter === k ? "border-ink bg-ink text-white" : "border-line bg-white hover:border-ink-2"}`}>
              {k === "ALL" ? "All" : k === "DECIDED" ? "Decided" : DECISION_META[k].label} <span className="num opacity-60">{counts[k]}</span>
            </Link>
          ))}
        </div>
        <div className="space-y-4">
          {shown.length === 0 ? <Empty title="Nothing to show">Try a different filter.</Empty> : shown.map((f) => <FlagCard key={f.id} f={f} runId={run.id} />)}
        </div>
      </div>
    </>
  );
}

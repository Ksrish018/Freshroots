import { q, one } from "@/lib/db";
import { latestRun, flagsForRun, activeKillSwitches } from "@/lib/queries";
import { PageHero, fmtDateTime, fmtDate } from "@/components/ui";
import { Pipeline, type PipelineData } from "@/components/Pipeline";

export const dynamic = "force-dynamic";

export default async function PipelinePage() {
  const run = await latestRun();
  const [flags, kills, counts, orders] = await Promise.all([
    run ? flagsForRun(run.id) : Promise.resolve([]),
    activeKillSwitches(),
    one<{ products: number; rows: number; weeks: number }>(
      "select (select count(*)::int from skus) as products, (select count(*)::int from weekly_sales) as rows, (select count(distinct week)::int from weekly_sales) as weeks"),
    q<{ status: string; n: number; units: number }>("select status, count(*)::int as n, coalesce(sum(qty),0)::int as units from pending_orders group by status"),
  ]);
  const byStatus = Object.fromEntries(orders.map((o) => [o.status, o]));
  const decisionCounts: Record<string, number> = {};
  for (const f of flags) decisionCounts[f.decision] = (decisionCounts[f.decision] ?? 0) + 1;
  const explainable = flags.filter((f) => f.decision !== "OK");

  const data: PipelineData = {
    runId: run?.id ?? null,
    runLabel: run ? `run #${run.id} · ${fmtDateTime(run.started_at)}` : "",
    stopped: run?.status === "stopped",
    products: counts?.products ?? 0,
    salesRows: counts?.rows ?? 0,
    weeks: Math.min(12, counts?.weeks ?? 0),
    snapshot: fmtDate(run?.snapshot_date),
    zohoPos: run?.summary?.zoho_pos ?? 0,
    zohoOk: !run?.warnings?.some((w) => w.ec === "EC-37"),
    onTheWay: (byStatus.approved?.units ?? 0) + (byStatus.placed?.units ?? 0),
    issues: (run?.data_check?.issues?.length ?? 0) + (run?.warnings?.length ?? 0),
    festivalAhead: flags.some((f) => f.facts.festival_ahead),
    counts: decisionCounts,
    urgent: flags.filter((f) => f.urgent).length,
    highDemand: flags.filter((f) => f.high_demand).length,
    holds: flags.filter((f) => f.hold).length,
    aiExplained: explainable.filter((f) => f.reason_source === "ai").length,
    explainable: explainable.length,
    decided: flags.filter((f) => f.d_action).length,
    awaiting: explainable.filter((f) => !f.d_action).length,
    ordersApproved: byStatus.approved?.n ?? 0,
    ordersPlaced: byStatus.placed?.n ?? 0,
    killSwitches: kills.length,
    skus: flags.map((f) => ({
      sku_id: f.sku_id, name: f.name, decision: f.decision, urgent: f.urgent, hold: f.hold, high_demand: f.high_demand,
      reason: f.reason, reason_source: f.reason_source, qty: f.qty, trace: f.trace,
    })),
  };

  return (
    <>
      <PageHero eyebrow="How it works" title={<>From raw data to a placed order,<br /><span className="text-stone-400">in ten clear steps.</span></>}
        sub="This is the full demand-planning pipeline. Run it, watch each stage light up, and select any stage to see what it does. You can also follow a single product to see exactly what happened to it along the way." />
      <div className="mx-auto max-w-7xl space-y-10 px-4 py-8 sm:px-6">
        <Pipeline data={data} />
        <section>
          <h2 className="tight text-2xl font-medium">Who does what</h2>
          <p className="mt-1 text-sm text-muted">New to the team? Pick your role at the top right. The app records your name with everything you do, so the team can always see who decided what.</p>
          <div className="mt-4 grid gap-3 md:grid-cols-2 lg:grid-cols-4">
            {[
              ["Demand planner", "Mon & Thu, about an hour", ["Review every suggestion in the Review queue", "Approve, change or reject, with a reason for changes", "Plan the products marked “Needs planner” by hand", "Resume a paused product once the rules are fixed"]],
              ["Procurement", "Mon & Thu, same day", ["Open each draft PO in Zoho from the Orders page", "Check the supplier and price, then issue the PO", "Decide held orders together with the planner", "Cancel an order here if it won't go ahead"]],
              ["Operations analyst", "Monthly", ["Record each month's stockouts and write-offs", "Mark the cause of each loss honestly", "Set a baseline loss for each product", "Watch the kill switch on the Losses page"]],
              ["Head of operations", "Monthly or as needed", ["Review the overview and the early warnings", "Agree rule changes with the demand planner", "Can step into any role if someone is away", "Owns the decision to add proper logins later"]],
            ].map(([role, when, tasks]) => (
              <div key={role as string} className="rounded-sm border border-line bg-surface p-5">
                <p className="font-medium">{role}</p>
                <p className="text-xs text-accent-ink">{when}</p>
                <ul className="mt-3 space-y-1.5 text-sm text-ink-2">{(tasks as string[]).map((t) => <li key={t}>• {t}</li>)}</ul>
              </div>
            ))}
          </div>
        </section>
      </div>
    </>
  );
}

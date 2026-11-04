import Link from "next/link";
import { latestRun, flagsForRun, salesBySku, earlyWarnings, activeKillSwitches } from "@/lib/queries";
import { RULES } from "@/lib/engine";
import { Badge, Card, DECISION_META, PageHero, SectionTitle, Tag, fmtDate, fmtDateTime, weeks } from "@/components/ui";
import { CoverStrip } from "@/components/CoverStrip";
import { RunButton } from "@/components/forms";
import { Sparkline } from "@/components/charts";
import { CountUp } from "@/components/CountUp";

export const dynamic = "force-dynamic";

function Tile({ label, value, tone, hint, href, i = 0 }: { label: string; value: number; tone: string; hint: string; href?: string; i?: number }) {
  const body = (
    <div className="lift reveal h-full rounded-sm border border-line bg-surface p-4 hover:border-ink-2" style={{ ["--i" as string]: i }}>
      <div className="flex items-center gap-2 text-xs text-muted"><span className="size-2 rounded-full" style={{ background: tone }} />{label}</div>
      <p className="tight num mt-2 text-4xl font-medium"><CountUp value={value} /></p>
      <p className="mt-1 text-xs text-muted">{hint}</p>
    </div>
  );
  return href ? <Link href={href}>{body}</Link> : body;
}

export default async function Overview() {
  const run = await latestRun();
  if (!run) {
    return (
      <PageHero eyebrow="Demand planner" title="No run yet." sub="Run the planning rules on the latest data to see which products need reordering.">
        <div className="mt-6"><RunButton dark /></div>
      </PageHero>
    );
  }
  const [flags, sales, warnings, kills] = await Promise.all([flagsForRun(run.id), salesBySku(), earlyWarnings(run), activeKillSwitches()]);
  const s = run.summary;
  const pending = flags.filter((f) => f.decision !== "OK" && !f.d_action);
  const festivalAhead = flags.some((f) => f.facts.festival_ahead);
  const issues = [...(run.data_check?.issues ?? []), ...(run.warnings ?? []), ...warnings];
  const stopped = run.status === "stopped";

  return (
    <>
      <PageHero
        eyebrow={`Run #${run.id} · ${run.trigger === "schedule" ? "scheduled" : "manual"} · ${fmtDateTime(run.started_at)}`}
        title={stopped ? <>The run was stopped as a precaution. <span className="text-stone-400">The demand planner will plan by hand today.</span></> :
          <>{s?.reorder ?? 0} product{s?.reorder === 1 ? " needs" : "s need"} reordering{s?.urgent ? <>, <span className="text-accent">{s.urgent} urgently</span></> : null}.<br /><span className="text-stone-400">{pending.length} {pending.length === 1 ? "item is" : "items are"} waiting for the demand planner's review.</span></>}
        sub={<>Data snapshot: <b className="text-stone-100">{fmtDate(run.snapshot_date)}</b> (sales up to {run.data_check?.lastSalesWeek}). The rules run every Monday and Thursday at 7 am, and you can also run them at any time.</>}
      >
        <div className="mt-6 flex flex-wrap items-center gap-3">
          {!stopped && <Link href="/review" className="inline-flex items-center rounded-sm bg-accent px-4 py-2 text-sm font-medium text-white hover:bg-accent-ink">Review flags →</Link>}
          <RunButton dark />
        </div>
        <div className="mt-6 flex flex-wrap gap-2">
          {festivalAhead && <Tag tone="dark">🎉 Festival season ahead: demand is raised by 25% for October, November and March</Tag>}
          <Tag tone="dark">AI explanations: {s?.ai ?? 0} of {flags.filter((f) => f.decision !== "OK").length}</Tag>
          <Tag tone="dark">Open Zoho purchase orders: {s?.zoho_pos ?? 0}</Tag>
          {kills.length > 0 && <Tag tone="dark">⛔ {kills.length} product(s) paused by the kill switch</Tag>}
        </div>
      </PageHero>

      <div className="mx-auto max-w-7xl space-y-10 px-4 py-8 sm:px-6">
        {stopped ? (
          <Card className="border-urgent/30 p-6">
            <p className="text-lg font-medium text-urgent">The data check failed, so no suggestions were made.</p>
            <ul className="mt-3 space-y-1 text-sm">{run.data_check?.issues.map((i, k) => <li key={k}><Tag>{i.ec}</Tag> {i.message}</li>)}</ul>
            <p className="mt-3 text-sm text-muted">Please fix the data and run the rules again. Until then, the demand planner will plan the usual way.</p>
          </Card>
        ) : (
          <>
            <div className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-6">
              <Tile i={0} label="Reorder now" value={s?.reorder ?? 0} tone={DECISION_META.REORDER.color} hint="Below the minimum stock level" href="/review?f=REORDER" />
              <Tile i={1} label="Units to order" value={s?.units ?? 0} tone={DECISION_META.REORDER.color} hint="If everything is approved" />
              <Tile i={2} label="Urgent" value={s?.urgent ?? 0} tone="var(--color-urgent)" hint="Less than 2 weeks of stock" href="/review" />
              <Tile i={3} label="Needs planner" value={s?.needs ?? 0} tone={DECISION_META.NEEDS_PLANNER.color} hint="The rules can't decide" href="/review?f=NEEDS_PLANNER" />
              <Tile i={4} label="Pause" value={s?.pause ?? 0} tone={DECISION_META.PAUSE.color} hint="Too much stock" href="/review?f=PAUSE" />
              <Tile i={5} label="Watch" value={s?.watch ?? 0} tone={DECISION_META.WATCH.color} hint="Close to a limit" href="/review?f=WATCH" />
            </div>

            <div className="grid gap-6 lg:grid-cols-3">
              <Card className="p-5 lg:col-span-2">
                <SectionTitle title="Weeks of stock" sub="How long current stock, plus orders on the way, will last at expected demand. Select a product for details." />
                <CoverStrip rows={flags.map((f) => ({
                  sku_id: f.sku_id, name: f.name, cover: f.cover_before, after: f.cover_after, decision: f.decision, urgent: f.urgent,
                  perishable: f.perishability !== "Low", min: Number(f.facts.min_weeks ?? 6), max: Number(f.facts.max_weeks ?? 14),
                }))} />
              </Card>
              <div className="space-y-6">
                <Card className="p-5">
                  <SectionTitle title="Needs attention" />
                  {pending.length === 0 ? <p className="text-sm text-muted">Every item in this run has a decision. ✓</p> : (
                    <ul className="divide-y divide-line">
                      {pending.slice(0, 7).map((f) => (
                        <li key={f.id} className="py-2.5">
                          <Link href={`/sku/${f.sku_id}`} className="flex items-center justify-between gap-2">
                            <span className="truncate text-sm">{f.name.replace("Freshroots ", "")}</span>
                            <span className="flex shrink-0 items-center gap-1.5">{f.urgent && <Tag tone="urgent">urgent</Tag>}<Badge decision={f.decision} /></span>
                          </Link>
                          <p className="mt-0.5 text-xs text-muted">{weeks(f.cover_before)} weeks of stock{f.qty ? ` · order ${f.qty} units` : ""}{f.hold ? " · on hold" : ""}</p>
                        </li>
                      ))}
                    </ul>
                  )}
                  <Link href="/review" className="mt-3 inline-block text-sm font-medium text-accent-ink">Open the review queue →</Link>
                </Card>
                <Card className="p-5">
                  <SectionTitle title="Signals" sub="Kill switches, early warnings and data notes" />
                  {kills.length === 0 && issues.length === 0 ? <p className="text-sm text-muted">Nothing needs your attention.</p> : (
                    <ul className="space-y-2 text-sm">
                      {kills.map((k) => <li key={k.id} className="text-urgent">⛔ {k.name.replace("Freshroots ", "")} is paused. {k.reason}</li>)}
                      {issues.map((i, k) => <li key={k} className="text-ink-2"><Tag tone={i.ec === "EC-18" ? "neutral" : "warn"}>{i.ec}</Tag> {i.message}</li>)}
                    </ul>
                  )}
                </Card>
              </div>
            </div>

            <section>
              <SectionTitle title="Demand pulse" sub="Sales over the last 16 weeks. The percentage compares the last 4 weeks with what the rules expected, including festival demand. Anything above +20% counts as high demand." />
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
                {flags.map((f) => {
                  const series = (sales[f.sku_id] ?? []).map((x) => ({ units: x.units, fest: false }));
                  const pct = f.facts.demand_vs_expected_pct as number | null;
                  const color = pct !== null && pct > 20 ? "#fe4b1e" : pct !== null && pct < -10 ? "#2563eb" : "#1c1917";
                  return (
                    <Link key={f.sku_id} href={`/sku/${f.sku_id}`} className="lift rounded-sm border border-line bg-surface p-3 hover:border-ink-2">
                      <div className="flex items-start justify-between gap-2">
                        <p className="line-clamp-1 text-sm">{f.name.replace("Freshroots ", "")}</p>
                        <Badge decision={f.decision} />
                      </div>
                      <Sparkline data={series} color={color} />
                      <div className="flex justify-between text-xs text-muted">
                        <span className="num">{series.at(-1)?.units ?? "–"} last week</span>
                        <span className="num" style={{ color }}>{pct === null ? "–" : `${pct > 0 ? "+" : ""}${pct}%`}</span>
                      </div>
                    </Link>
                  );
                })}
              </div>
            </section>

            <Card className="grid gap-6 p-6 md:grid-cols-4">
              <div className="md:col-span-1">
                <p className="tight text-xl font-medium">How suggestions are made</p>
                <p className="mt-1 text-xs text-muted">Planning rules {RULES.version}</p>
              </div>
              {[
                ["Festival first", "In October, November and March, expected demand is raised by 25% before any check. Past festival weeks are scaled back, so the uplift is never counted twice."],
                ["Stock limits", "Below 6 weeks of stock means reorder, and above 14 weeks means pause. Perishables use 3–4 weeks, and their orders are capped at the 4-week limit."],
                ["People decide", "When demand is more than 20% above normal, the order is 1.5 times larger. Large orders get a pre-order check. The demand planner approves every suggestion, and procurement places every order."],
              ].map(([t, d]) => (
                <div key={t}><p className="font-medium">{t}</p><p className="mt-1 text-sm text-muted">{d}</p></div>
              ))}
            </Card>
          </>
        )}
      </div>
    </>
  );
}

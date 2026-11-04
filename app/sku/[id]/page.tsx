import Link from "next/link";
import { notFound } from "next/navigation";
import { q } from "@/lib/db";
import { latestRun, flagsForRun, festivalMap } from "@/lib/queries";
import { RULES, festivalLookup, parseWeek, weekLabelOf, weekThursday } from "@/lib/engine";
import { Badge, Card, PageHero, SectionTitle, Tag, fmtDateTime, weeks } from "@/components/ui";
import { SalesChart, ProjectionChart } from "@/components/charts";
import { DecideForm } from "@/components/forms";

export const dynamic = "force-dynamic";

const ym = (d: Date) => `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;

export default async function SkuPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const run = await latestRun();
  if (!run) notFound();
  const [flags, sales, fest, history] = await Promise.all([
    flagsForRun(run.id),
    q<{ week: string; units: number }>("select week, units from weekly_sales where sku_id = $1 order by week", [id]),
    festivalMap(),
    q<{ run_id: number; decision: string; qty: number; action: string | null; final_qty: number | null; reason: string | null; decided_at: string | null; started_at: string }>(
      `select f.run_id, f.decision, f.qty, d.action, d.final_qty, d.reason, d.decided_at, r.started_at
         from flags f join runs r on r.id = f.run_id left join decisions d on d.flag_id = f.id
        where f.sku_id = $1 order by f.run_id desc limit 10`, [id]),
  ]);
  const f = flags.find((x) => x.sku_id === id);
  if (!f) notFound();
  const { isFestival } = festivalLookup(fest);
  const base = Number(f.facts.base_weekly_demand ?? 0);

  // Sales chart: actuals, rolling 4-week average, and what the rules expect (base × festival).
  const salesData = sales.map((s, i) => {
    const p = parseWeek(s.week)!;
    const isF = isFestival(ym(weekThursday(p.year, p.week)));
    const win = sales.slice(Math.max(0, i - 3), i + 1);
    return { week: s.week, units: Number(s.units), fest: isF, avg4: i >= 3 ? win.reduce((a, x) => a + Number(x.units), 0) / win.length : null, base: base * (isF ? RULES.festivalUplift : 1) };
  });

  // Projection: stock week by week, with and without the suggested order.
  const last = parseWeek(run.data_check?.lastSalesWeek ?? sales.at(-1)!.week)!;
  const lastThu = weekThursday(last.year, last.week);
  const fwd = Array.from({ length: 20 }, (_, i) => {
    const t = new Date(lastThu.getTime() + 7 * 86400000 * (i + 1));
    return { label: weekLabelOf(t), fest: isFestival(ym(t)), demand: base * (isFestival(ym(t)) ? RULES.festivalUplift : 1) };
  });
  const minW = Number(f.facts.min_weeks), maxW = Number(f.facts.max_weeks);
  const stockFor = (start: number, wks: number) => fwd.slice(start, start + wks).reduce((a, x) => a + x.demand, 0);
  const startStock = Number(f.facts.stock_on_hand) + Number(f.facts.on_the_way);
  const orderQty = f.d_action ? Number(f.d_qty ?? 0) : f.qty;
  let a = startStock, b = startStock + orderQty;
  const proj = fwd.map((w, i) => {
    const row = { week: w.label, noOrder: Math.max(a, 0), withOrder: orderQty > 0 ? Math.max(b, 0) : null, fest: w.fest };
    a -= w.demand; b -= w.demand;
    return row;
  });
  const minUnits = fwd.map((_, i) => stockFor(i, minW));
  const maxUnits = fwd.map((_, i) => stockFor(i, maxW));
  const ecs = f.facts.edge_cases ?? [];

  return (
    <>
      <PageHero eyebrow={`${f.sku_id} · ${f.category} · ${f.perishability === "Low" ? "non-perishable" : "perishable"}`}
        title={<>{f.name.replace("Freshroots ", "")}<br /><span className="text-stone-400">{weeks(f.cover_before)} weeks of stock.</span></>}
        sub={f.reason}>
        <div className="mt-5 flex flex-wrap gap-2"><Badge decision={f.decision} />{f.urgent && <Tag tone="urgent">Urgent</Tag>}{f.hold && <Tag tone="warn">On hold</Tag>}{f.high_demand && <Tag tone="dark">High demand</Tag>}</div>
      </PageHero>
      <div className="mx-auto max-w-7xl space-y-6 px-4 py-8 sm:px-6">
        <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
          {[
            ["On hand", `${f.facts.stock_on_hand}`, "units"],
            ["On the way", `${f.facts.on_the_way}`, "approved orders and open POs"],
            ["Normal demand", `${f.facts.base_weekly_demand}`, "units a week"],
            ["Next week", `${f.facts.next_week_demand}`, "expected units"],
            ["Safe range", `${minW}–${maxW}`, "weeks"],
          ].map(([l, v, h], i) => (
            <Card key={l} className="lift reveal p-4" style={{ ["--i" as string]: i } as React.CSSProperties}><p className="text-xs text-muted">{l}</p><p className="num tight mt-1 text-3xl font-medium">{v}</p><p className="text-xs text-muted">{h}</p></Card>
          ))}
        </div>

        <div className="grid gap-6 lg:grid-cols-2">
          <Card className="p-5">
            <SectionTitle title="Sales over 16 weeks" sub="Orange bars are festival weeks. The dashed line shows what the rules expect." />
            <SalesChart data={salesData} />
          </Card>
          <Card className="p-5">
            <SectionTitle title="Stock projection" sub="How much stock will be left each week at expected demand. The green band is this product's safe range." />
            <ProjectionChart data={proj} minUnits={minUnits} maxUnits={maxUnits} />
          </Card>
        </div>

        <div className="grid gap-6 lg:grid-cols-[1.4fr_1fr]">
          <Card className="p-5">
            <SectionTitle title="How this decision was made" sub="Each step the rules took. Highlighted steps are special cases the system handled." />
            <ol className="relative space-y-3 border-l border-line pl-5">
              {f.trace.map((t, i) => (
                <li key={i} className="relative">
                  <span className="absolute -left-[25px] top-1.5 size-2.5 rounded-full border-2 border-white" style={{ background: t.ec ? "var(--color-watch)" : "var(--color-ink)" }} />
                  <p className="text-xs font-medium uppercase tracking-wide text-muted">{t.step} {t.ec && <Tag tone="warn">{t.ec}</Tag>}</p>
                  <p className="text-sm">{t.detail}</p>
                </li>
              ))}
            </ol>
            {ecs.length > 0 && <p className="mt-4 text-xs text-muted">Special cases handled here: {ecs.join(", ")}. See <Link href="/data" className="underline">Data health</Link> for details.</p>}
          </Card>
          <div className="space-y-6">
            <Card className="p-5">
              <SectionTitle title="Decision" />
              {f.d_action ? (
                <p className="text-sm"><b>{f.d_action}</b>{f.d_qty ? ` · ${f.d_qty} units` : ""}{f.d_reason ? ` · “${f.d_reason}”` : ""} <span className="text-muted">· {f.d_by ? `by ${f.d_by}, ` : ""}{fmtDateTime(f.d_at)}</span></p>
              ) : f.decision === "OK" ? <p className="text-sm text-muted">No action is needed.</p> : (
                <DecideForm flagId={f.id} qty={f.qty || f.std_qty} decision={f.decision} older={false} />
              )}
            </Card>
            <Card className="p-5">
              <SectionTitle title="History" />
              <ul className="divide-y divide-line text-sm">
                {history.map((h) => (
                  <li key={h.run_id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                    <span className="text-muted">Run #{h.run_id} · {fmtDateTime(h.started_at)}</span>
                    <span className="flex items-center gap-2"><Badge decision={h.decision} />{h.action && <span className="text-xs">{h.action}{h.final_qty ? ` ${h.final_qty}` : ""}</span>}</span>
                  </li>
                ))}
              </ul>
            </Card>
          </div>
        </div>
      </div>
    </>
  );
}

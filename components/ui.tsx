import type { ReactNode } from "react";

export const DECISION_META: Record<string, { label: string; color: string; bg: string; hint: string }> = {
  REORDER: { label: "Reorder", color: "var(--color-reorder)", bg: "#fe4b1e14", hint: "Stock is below the minimum. Order now." },
  NEEDS_PLANNER: { label: "Needs planner", color: "var(--color-needs)", bg: "#7c3aed14", hint: "The rules can't decide. Plan this by hand." },
  PAUSE: { label: "Pause", color: "var(--color-pause)", bg: "#2563eb14", hint: "There is too much stock. Skip the next order." },
  WATCH: { label: "Watch", color: "var(--color-watch)", bg: "#d9770614", hint: "Stock is close to a limit. Check at the next run." },
  OK: { label: "OK", color: "var(--color-ok)", bg: "#15803d14", hint: "Stock is within the safe range." },
};

export function Badge({ decision }: { decision: string }) {
  const m = DECISION_META[decision] ?? DECISION_META.OK;
  return (
    <span className="inline-flex items-center gap-1.5 rounded-sm px-2 py-0.5 text-xs font-semibold" style={{ color: m.color, background: m.bg }}>
      <span className="size-1.5 rounded-full" style={{ background: m.color }} />
      {m.label}
    </span>
  );
}

export function Tag({ children, tone = "neutral" }: { children: ReactNode; tone?: "neutral" | "urgent" | "ai" | "dark" | "warn" }) {
  const styles = {
    neutral: "bg-stone-100 text-ink-2",
    urgent: "bg-red-50 text-urgent",
    ai: "bg-orange-50 text-accent-ink",
    dark: "bg-white/10 text-white",
    warn: "bg-amber-50 text-amber-800",
  }[tone];
  return <span className={`inline-flex items-center rounded-sm px-1.5 py-0.5 text-[11px] font-medium ${styles}`}>{children}</span>;
}

export function Card({ children, className = "", style }: { children: ReactNode; className?: string; style?: React.CSSProperties }) {
  return <section className={`rounded-sm border border-line bg-surface ${className}`} style={style}>{children}</section>;
}

export function SectionTitle({ title, sub, right }: { title: string; sub?: string; right?: ReactNode }) {
  return (
    <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h2 className="tight text-2xl font-medium">{title}</h2>
        {sub && <p className="mt-1 text-sm text-muted">{sub}</p>}
      </div>
      {right}
    </div>
  );
}

export function PageHero({ eyebrow, title, sub, children }: { eyebrow: string; title: ReactNode; sub?: ReactNode; children?: ReactNode }) {
  return (
    <div className="glow bg-hero text-stone-50">
      <div className="mx-auto max-w-7xl px-4 pb-10 pt-8 sm:px-6">
        <p className="reveal text-xs font-medium uppercase tracking-[0.18em] text-accent">{eyebrow}</p>
        <h1 className="reveal tight mt-3 max-w-4xl text-4xl font-normal leading-[1.05] sm:text-5xl" style={{ ["--i" as string]: 1 }}>{title}</h1>
        {sub && <div className="reveal mt-4 max-w-3xl text-sm text-stone-300 sm:text-base" style={{ ["--i" as string]: 2 }}>{sub}</div>}
        <div className="reveal" style={{ ["--i" as string]: 3 }}>{children}</div>
      </div>
    </div>
  );
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <Card className="p-8 text-center">
      <p className="text-lg font-medium">{title}</p>
      {children && <div className="mt-2 text-sm text-muted">{children}</div>}
    </Card>
  );
}

export const weeks = (n: number | null | undefined) => (n === null || n === undefined ? "–" : n > 52 ? "52+" : n.toFixed(1));
export const inr = (n: number) => `₹${Math.round(n).toLocaleString("en-IN")}`;
export const fmtDate = (s: string | null | undefined) =>
  s ? new Date(s.length === 10 ? s + "T00:00:00" : s).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) : "–";
export const fmtDateTime = (s: string | null | undefined) =>
  s ? new Date(s).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kolkata" }) : "–";

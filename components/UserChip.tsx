"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";

const ROLES = ["Demand planner", "Procurement", "Operations analyst", "Head of operations"];
const COOKIE = "fr_user";

function read(): { name: string; role: string } | null {
  const m = document.cookie.match(new RegExp(`(?:^|; )${COOKIE}=([^;]*)`));
  if (!m) return null;
  try { return JSON.parse(decodeURIComponent(m[1])); } catch { return null; }
}

// "You are: name · role". Set once per browser so every action records who did it.
export function UserChip() {
  const router = useRouter();
  const [user, setUser] = useState<{ name: string; role: string } | null>(null);
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [role, setRole] = useState(ROLES[0]);

  useEffect(() => {
    const u = read();
    setUser(u);
    if (u) { setName(u.name); setRole(u.role); } else setOpen(false);
  }, []);

  function save(e: React.FormEvent) {
    e.preventDefault();
    const u = { name: name.trim().slice(0, 60), role };
    if (!u.name) return;
    document.cookie = `${COOKIE}=${encodeURIComponent(JSON.stringify(u))}; path=/; max-age=${60 * 60 * 24 * 365}; samesite=lax`;
    setUser(u);
    setOpen(false);
    router.refresh();
  }

  return (
    <div className="relative shrink-0">
      <button onClick={() => setOpen(!open)}
        className={`flex items-center gap-2 rounded-sm px-2.5 py-1.5 text-xs transition ${user ? "text-stone-300 hover:bg-white/10" : "bg-accent text-white hover:bg-accent-ink"}`}>
        {user ? <><span className="flex size-5 items-center justify-center rounded-full bg-white/15 text-[10px] font-semibold">{user.name[0]?.toUpperCase()}</span>
          <span className="hidden max-w-40 truncate sm:inline">{user.name} · {user.role}</span></> : "Who are you?"}
      </button>
      {open && (
        <form onSubmit={save} className="absolute right-0 top-10 z-40 w-72 space-y-3 rounded-sm border border-line bg-white p-4 text-ink shadow-xl">
          <p className="text-sm font-medium">Tell us who you are</p>
          <p className="text-xs text-muted">Your name and role are recorded with each decision, so anyone can see who did what.</p>
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Your name" required autoFocus
            className="w-full rounded-sm border border-line px-3 py-2 text-sm outline-none focus:border-ink" />
          <select value={role} onChange={(e) => setRole(e.target.value)} className="w-full rounded-sm border border-line px-3 py-2 text-sm" aria-label="Role">
            {ROLES.map((r) => <option key={r}>{r}</option>)}
          </select>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setOpen(false)} className="rounded-sm px-3 py-1.5 text-sm text-muted">Cancel</button>
            <button className="rounded-sm bg-accent px-3 py-1.5 text-sm font-medium text-white hover:bg-accent-ink">Save</button>
          </div>
        </form>
      )}
    </div>
  );
}

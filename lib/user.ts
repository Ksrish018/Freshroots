import { cookies } from "next/headers";

// Roles, not people: anyone who joins can take a role. Each action records who did it.
// Note: this is self-declared (no login yet), so it supports accountability, not security.
export const ROLES = ["Demand planner", "Procurement", "Operations analyst", "Head of operations"] as const;
export type Role = (typeof ROLES)[number];
export const USER_COOKIE = "fr_user";

export const CAN = {
  decide: ["Demand planner", "Head of operations"],
  orders: ["Procurement", "Head of operations"],
  losses: ["Operations analyst", "Head of operations"],
  resume: ["Demand planner", "Head of operations"],
} as const satisfies Record<string, readonly Role[]>;

export interface User { name: string; role: Role }

export async function currentUser(): Promise<User | null> {
  const raw = (await cookies()).get(USER_COOKIE)?.value;
  if (!raw) return null;
  try {
    const u = JSON.parse(decodeURIComponent(raw));
    if (typeof u.name === "string" && u.name.trim() && ROLES.includes(u.role)) return { name: u.name.trim().slice(0, 60), role: u.role };
  } catch {}
  return null;
}

export const label = (u: User) => `${u.name} (${u.role})`;

// Returns an error message if the current person can't do this, otherwise the user.
export async function requireRole(allowed: readonly Role[], what: string): Promise<User | string> {
  const u = await currentUser();
  if (!u) return "Please add your name and role at the top of the page first, so we know who did this.";
  if (!allowed.includes(u.role)) return `Only the ${allowed.map((r) => r.toLowerCase()).join(" or ")} can ${what}. If that's your role, change it at the top of the page.`;
  return u;
}

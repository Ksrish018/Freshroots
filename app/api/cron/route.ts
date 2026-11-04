import { NextResponse, type NextRequest } from "next/server";
import { executeRun } from "@/lib/run";

export const maxDuration = 60;

// Called by Vercel Cron every Monday and Thursday at 07:00 IST.
export async function GET(req: NextRequest) {
  if (!process.env.CRON_SECRET || req.headers.get("authorization") !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: "unauthorised" }, { status: 401 });
  }
  const r = await executeRun("schedule");
  return NextResponse.json(r, { status: r.error ? 409 : 200 });
}

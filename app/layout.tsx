import type { Metadata } from "next";
import { Figtree } from "next/font/google";
import { Nav } from "@/components/Nav";
import { DemoBanner } from "@/components/DemoBanner";
import { isDemo } from "@/lib/demo";
import "./globals.css";

const figtree = Figtree({ subsets: ["latin"], variable: "--font-figtree" });

export const metadata: Metadata = {
  title: "Freshroots Demand Planner",
  description: "Twice-weekly reorder suggestions based on the company's planning rules, clearly explained, reviewed by people and tracked against real losses.",
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={figtree.variable}>
      <body className="min-h-screen font-sans">
        {(await isDemo()) && <DemoBanner />}
        <Nav />
        <main>{children}</main>
        <footer className="mx-auto max-w-7xl px-4 py-10 text-xs text-muted sm:px-6">
          Freshroots Demand Planner · Planning rules, version 1 · The system suggests; people decide. In Zoho, the app only creates draft purchase orders; procurement issues them.
        </footer>
      </body>
    </html>
  );
}

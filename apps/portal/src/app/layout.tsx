import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Fachwerk – Lehrkräfte-Portal",
  description: "Schlanker Eingabeteil für das eigene Personenblatt, Rückmeldungen, Wünsche und Vereinbarungen.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="de">
      <body className="min-h-screen bg-slate-50 text-slate-900 antialiased">{children}</body>
    </html>
  );
}

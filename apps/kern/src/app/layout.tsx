import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Fachwerk – Personalplanung & Unterrichtsverteilung",
  description: "Schulisches Planungswerkzeug im Verwaltungsnetz (Stufe 0 – Durchstich).",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="de">
      <body className="min-h-screen antialiased">{children}</body>
    </html>
  );
}

import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Fachwerk – Personalplanung & Unterrichtsverteilung",
  description: "Planungswerkzeug für das Personal einer Schule.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="de">
      <body className="min-h-screen antialiased">{children}</body>
    </html>
  );
}

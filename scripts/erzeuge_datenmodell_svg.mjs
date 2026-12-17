#!/usr/bin/env node
/**
 * Erzeugt eine 100 % offline-fähige HTML-Datei (gesamtwerkzeug-datenmodell.html)
 * mit lokal gerendertem SVG direkt aus dem Mermaid-Block in gesamtwerkzeug-hauptentwurf.md.
 */
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const md = fs.readFileSync(path.join(root, "gesamtwerkzeug-hauptentwurf.md"), "utf-8");
const m = md.match(/```mermaid\n([\s\S]*?)\n```/);
if (!m) throw new Error("Kein Mermaid-Block in gesamtwerkzeug-hauptentwurf.md gefunden.");
const mermaidSrc = m[1].trim();

// Gruppierung der 22 fachlichen Tabellen nach Bereichen (übersichtliche Spaltenanordnung)
const groups = [
  {
    title: "Zeitachse & Prognose",
    color: "#e0f2fe",
    stroke: "#0369a1",
    nodes: ["PLANSTAND", "PROGNOSESZENARIO", "EINGANGSPROGNOSE", "UEBERGANGSANNAHME"],
  },
  {
    title: "Kataloge & Personal",
    color: "#fef3c7",
    stroke: "#b45309",
    nodes: ["FACH", "PERSON", "KAPAZITAET", "QUALIFIKATION", "PERSON_QUALIFIKATION"],
  },
  {
    title: "Aufgaben & Soll",
    color: "#dcfce7",
    stroke: "#15803d",
    nodes: ["SCHULPROGRAMMZIEL", "AUFGABE", "VORAUSSETZUNG", "BEDARF", "STUNDENTAFEL", "JAHRGANGSGERUEST"],
  },
  {
    title: "Einsatz, UV & Entwicklung",
    color: "#f3e8ff",
    stroke: "#7e22ce",
    nodes: ["EINSATZ", "LERNGRUPPE", "ZUTEILUNG", "FACHRAHMEN", "FACHSCHAFTSSTATUS", "WUNSCH", "VEREINBARUNG"],
  },
];

const edges = [];
for (const line of mermaidSrc.split("\n")) {
  const em = line.trim().match(/^([A-Z_]+)\s+([^\s]+)\s+([A-Z_]+)\s*:\s*"([^"]+)"$/);
  if (em) edges.push({ from: em[1], card: em[2], to: em[3], label: em[4] });
}

const colWidth = 265;
const boxW = 215;
const boxH = 42;
const rowGap = 24;
const padX = 28;
const padY = 58;

const pos = new Map();
let maxY = 0;
groups.forEach((g, gi) => {
  const x = padX + gi * colWidth;
  g.nodes.forEach((n, ni) => {
    const y = padY + 26 + ni * (boxH + rowGap);
    pos.set(n, { x, y, cx: x + boxW / 2, cy: y + boxH / 2, group: g });
    maxY = Math.max(maxY, y + boxH);
  });
});

const svgW = padX * 2 + groups.length * colWidth - (colWidth - boxW);
const svgH = maxY + 46;

function esc(s) {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

const groupBoxes = groups
  .map((g, gi) => {
    const x = padX + gi * colWidth - 12;
    const h = g.nodes.length * (boxH + rowGap) + 34;
    return `<rect x="${x}" y="${padY - 12}" width="${boxW + 24}" height="${h}" rx="10" fill="${g.color}" fill-opacity="0.35" stroke="${g.stroke}" stroke-opacity="0.35" stroke-width="1.2"/>
    <text x="${x + 12}" y="${padY + 8}" font-size="12" font-weight="700" fill="${g.stroke}">${esc(g.title)}</text>`;
  })
  .join("\n");

const edgePaths = edges
  .map((e) => {
    const a = pos.get(e.from);
    const b = pos.get(e.to);
    if (!a || !b) return "";
    if (e.from === e.to) {
      const rx = a.x + boxW;
      const ry = a.cy;
      return `<path d="M ${rx} ${ry - 8} C ${rx + 26} ${ry - 24}, ${rx + 26} ${ry + 24}, ${rx} ${ry + 8}" fill="none" stroke="#64748b" stroke-width="1.3" marker-end="url(#arrow)"><title>${esc(e.from)} → ${esc(e.to)}: ${esc(e.label)}</title></path>`;
    }
    const dx = b.cx - a.cx;
    const x1 = dx >= 0 ? a.x + boxW : a.x;
    const x2 = dx >= 0 ? b.x : b.x + boxW;
    if (Math.abs(a.x - b.x) < 10) {
      const sideX = a.x - 10;
      return `<path d="M ${a.x} ${a.cy} C ${sideX - 18} ${a.cy}, ${sideX - 18} ${b.cy}, ${b.x} ${b.cy}" fill="none" stroke="#94a3b8" stroke-width="1.1" marker-end="url(#arrow)"><title>${esc(e.from)} → ${esc(e.to)}: ${esc(e.label)}</title></path>`;
    }
    const mx = (x1 + x2) / 2;
    return `<path d="M ${x1} ${a.cy} C ${mx} ${a.cy}, ${mx} ${b.cy}, ${x2} ${b.cy}" fill="none" stroke="#94a3b8" stroke-width="1.05" stroke-opacity="0.72" marker-end="url(#arrow)"><title>${esc(e.from)} → ${esc(e.to)}: ${esc(e.label)}</title></path>`;
  })
  .join("\n");

const nodeBoxes = [...pos.entries()]
  .map(([name, p]) => {
    const selfRefs = edges.filter((e) => e.from === name && e.to === name).map((e) => e.label);
    const sub = selfRefs.length > 0 ? `↻ ${selfRefs.join(" · ")}` : `${edges.filter((e) => e.from === name || e.to === name).length} Bezüge`;
    return `<g>
      <rect x="${p.x}" y="${p.y}" width="${boxW}" height="${boxH}" rx="7" fill="#ffffff" stroke="${p.group.stroke}" stroke-width="1.5"/>
      <text x="${p.x + 10}" y="${p.y + 18}" font-size="11.5" font-weight="700" font-family="ui-monospace, SFMono-Regular, Menlo, monospace" fill="#0f172a">${esc(name)}</text>
      <text x="${p.x + 10}" y="${p.y + 33}" font-size="9.5" fill="#475569">${esc(sub)}</text>
    </g>`;
  })
  .join("\n");

const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${svgW} ${svgH}" width="100%" role="img" aria-label="Datenmodell Aufgabenkarte (22 Tabellen, 4 Selbstbezüge)">
  <defs>
    <marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="#64748b"/>
    </marker>
  </defs>
  <rect width="100%" height="100%" fill="#f8fafc" rx="8"/>
  <text x="${padX}" y="28" font-size="15" font-weight="700" fill="#0f172a">Fachwerk – Datenmodell Aufgabenkarte (22 Tabellen, ${edges.length} Beziehungen, 4 Selbstbezüge)</text>
  ${groupBoxes}
  ${edgePaths}
  ${nodeBoxes}
</svg>`;

const htmlOut = `<!doctype html>
<html lang="de"><head><meta charset="utf-8"><title>Datenmodell Aufgabenkarte (Offline-SVG)</title>
<style>
body{font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;background:#f1f5f9;color:#0f172a;margin:0;padding:20px}
.panel{background:#fff;padding:16px;border-radius:10px;border:1px solid #cbd5e1;overflow-x:auto;max-width:1280px;margin:0 auto}
.hint{color:#475569;font-size:12px;margin:12px auto 0;max-width:1280px}
details{max-width:1280px;margin:12px auto 0;background:#fff;border:1px solid #cbd5e1;border-radius:8px;padding:10px 14px;font-size:12px}
pre.mermaid{margin:8px 0 0;overflow-x:auto;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px;color:#334155}
</style></head><body>
<div class="panel">
${svg}
</div>
<p class="hint">Datenmodell des Hauptentwurfs (alle 22 fachlichen Tabellen inkl. 4 Selbstbezügen), Stand 17. Dezember 2026. 100 % offline ohne externe CDN-Skripte; erzeugt aus dem Mermaid-Block in Abschnitt 2.1 mit <code>scripts/erzeuge_datenmodell_svg.mjs</code>.</p>
<details><summary>Mermaid-Quelltext (synchron zu gesamtwerkzeug-hauptentwurf.md)</summary>
<pre class="mermaid" id="dm">
${esc(mermaidSrc)}
</pre>
</details>
</body></html>
`;

fs.writeFileSync(path.join(root, "gesamtwerkzeug-datenmodell.html"), htmlOut, "utf-8");
console.log(`Offline-SVG erzeugt: ${pos.size} Tabellen, ${edges.length} Beziehungen.`);

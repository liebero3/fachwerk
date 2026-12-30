import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as esbuild from "esbuild";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const appDir = path.resolve(__dirname, "..");
const repoRoot = path.resolve(appDir, "../..");
const outDir = path.join(appDir, "web");

const wasmCandidates = [
  path.join(repoRoot, "node_modules/sql.js/dist/sql-wasm.wasm"),
  path.join(appDir, "node_modules/sql.js/dist/sql-wasm.wasm"),
];
const wasmPath = wasmCandidates.find((p) => fs.existsSync(p));
if (!wasmPath) {
  throw new Error("sql-wasm.wasm wurde in node_modules/sql.js/dist nicht gefunden.");
}

const wasmBase64 = fs.readFileSync(wasmPath).toString("base64");
fs.mkdirSync(outDir, { recursive: true });

await esbuild.build({
  entryPoints: [path.join(appDir, "src/web-entry.ts")],
  outfile: path.join(outDir, "extraktor.bundle.js"),
  bundle: true,
  format: "iife",
  platform: "browser",
  target: ["es2022"],
  minify: true,
  define: {
    __SQL_WASM_BASE64__: JSON.stringify(wasmBase64),
  },
  // sql.js browser build references fs/path/crypto inside dead Node branches
  plugins: [
    {
      name: "stub-node-builtins",
      setup(build) {
        build.onResolve({ filter: /^(fs|path|crypto|node:fs|node:path|node:crypto)$/ }, (args) => ({
          path: args.path,
          namespace: "node-stub",
        }));
        build.onLoad({ filter: /.*/, namespace: "node-stub" }, () => ({
          contents: "export default {};",
          loader: "js",
        }));
      },
    },
  ],
});

const html = `<!doctype html>
<html lang="de">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'unsafe-inline'; connect-src 'none'; img-src 'none'; form-action 'none';" />
  <title>Fachwerk · Offline-SVWS-Extraktor</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; max-width: 760px; margin: 2rem auto; padding: 0 1rem; color: #0f172a; background: #f8fafc; }
    .card { background: #fff; border: 1px solid #e2e8f0; border-radius: 8px; padding: 1.25rem; }
    h1 { font-size: 1.35rem; margin: 0 0 .5rem; }
    p { font-size: .9rem; color: #334155; line-height: 1.45; }
    .row { display: flex; flex-wrap: wrap; gap: .75rem; align-items: center; margin-top: 1rem; }
    button { background: #0f172a; color: #fff; border: 0; border-radius: 6px; padding: .55rem 1rem; font-size: .85rem; font-weight: 600; cursor: pointer; }
    button.sec { background: #e2e8f0; color: #0f172a; }
    button:disabled { opacity: .5; cursor: not-allowed; }
    input[type="number"] { width: 8rem; padding: .4rem .5rem; border: 1px solid #cbd5e1; border-radius: 6px; }
    input[type="password"], input[type="text"] { flex: 1 1 18rem; min-width: 14rem; padding: .45rem .6rem; border: 1px solid #cbd5e1; border-radius: 6px; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: .82rem; }
    .salt-box { margin-top: 1rem; padding: .85rem; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 6px; }
    .salt-box label { display: block; font-size: .85rem; font-weight: 600; color: #1e293b; }
    .hint { margin-top: .5rem; font-size: .8rem; line-height: 1.4; color: #475569; }
    pre { background: #f1f5f9; padding: .75rem; border-radius: 6px; font-size: .78rem; overflow-x: auto; max-height: 360px; }
    #status { margin-top: .85rem; font-size: .9rem; font-weight: 600; }
  </style>
</head>
<body>
  <div class="card">
    <h1>Fachwerk · Eigenständiger Offline-SVWS-Extraktor</h1>
    <p>
      Dieses Werkzeug läuft <strong>vollständig lokal im Browser</strong> (ohne Server, ohne Sitzung,
      Netzwerkzugriff per <code>connect-src 'none'</code> technisch gesperrt). Die gewählte
      SVWS-SQLite-Sicherung (<code>.sqlite</code> oder <code>.zip</code>) verlässt diesen Rechner nicht.
      Es werden weder Passwort-/Benutzer-Tabellen noch Schüler-Einzeldaten oder Ermäßigungsgründe exportiert.
    </p>
    <div class="row">
      <label>SVWS-Sicherung: <input id="svws-file" type="file" accept=".sqlite,.sqlite3,.zip" /></label>
    </div>
    <div class="salt-box">
      <label for="bf-salt">Schulspezifischer Salt für Teilgruppen (empfohlen, mind. 16 Zeichen)</label>
      <div class="row" style="margin-top: .5rem;">
        <input id="bf-salt" type="password" autocomplete="off" spellcheck="false" placeholder="Mind. 16 Zeichen eingeben oder zufällig erzeugen" />
        <button id="btn-salt-generate" class="sec" type="button">Zufälligen Salt erzeugen</button>
        <button id="btn-salt-toggle" class="sec" type="button">Anzeigen</button>
        <button id="btn-salt-download" class="sec" type="button" disabled>Salt lokal sichern</button>
      </div>
      <div id="salt-info" class="hint" aria-live="polite"></div>
    </div>
    <div class="row">
      <label>Abschnitt-ID (optional): <input id="abschnitt-id" type="number" placeholder="automatisch" /></label>
      <button id="btn-extract" type="button">Importpaket (.json) erzeugen</button>
      <button id="btn-diagnose" class="sec" type="button">Anonyme Diagnose (.json)</button>
    </div>
    <div id="status" role="status"></div>
    <pre id="output"></pre>
  </div>
  <script src="./extraktor.bundle.js"></script>
</body>
</html>
`;

fs.writeFileSync(path.join(outDir, "index.html"), html, "utf-8");
console.log(`Offline-Extraktor gebaut: ${outDir}`);

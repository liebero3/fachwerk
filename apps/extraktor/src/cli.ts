#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { diagnoseAusDateiNode, extrahiereAusDateiNode } from "@fachwerk/svws/node";

function usage(): never {
  console.error(`Verwendung:
  fachwerk-extraktor extract <sicherung.sqlite|sicherung.zip> [-o paket.json] [--abschnitt ID]
  fachwerk-extraktor diagnose <sicherung.sqlite|sicherung.zip> [--abschnitt ID]`);
  process.exit(1);
}

async function main() {
  const args = process.argv.slice(2);
  const cmd = args[0];
  const inputPath = args[1];
  if (!cmd || !inputPath || (cmd !== "extract" && cmd !== "diagnose")) {
    usage();
  }

  let outPath: string | null = null;
  let abschnittId: number | undefined;
  for (let i = 2; i < args.length; i++) {
    if (args[i] === "-o" && args[i + 1]) {
      outPath = args[++i]!;
    } else if (args[i] === "--abschnitt" && args[i + 1]) {
      abschnittId = Number.parseInt(args[++i]!, 10);
    }
  }

  if (cmd === "diagnose") {
    const bericht = await diagnoseAusDateiNode(inputPath, { abschnittId });
    const json = JSON.stringify(bericht, null, 2) + "\n";
    if (outPath) {
      fs.mkdirSync(path.dirname(outPath), { recursive: true });
      fs.writeFileSync(outPath, json, "utf-8");
      console.error(`Anonymer Diagnosebericht geschrieben: ${outPath}`);
    } else {
      process.stdout.write(json);
    }
    return;
  }

  const paket = await extrahiereAusDateiNode(inputPath, { abschnittId });
  const target = outPath ?? `${path.basename(inputPath, path.extname(inputPath))}.fachwerk-import.v1.json`;
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, JSON.stringify(paket, null, 2) + "\n", "utf-8");
  console.error(
    `Importpaket erzeugt: ${target} (${paket.personen.length} Personen, ${paket.lerngruppen.length} Lerngruppen, SHA-256 ${paket.paket_sha256.slice(0, 12)}…)`,
  );
}

main().catch((err) => {
  console.error(`Fehler: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});

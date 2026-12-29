#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import {
  diagnoseAusDateiNode,
  extrahiereAusDateiNode,
  MIN_TEILGRUPPEN_SALT_LAENGE,
  validiereTeilgruppenSalt,
} from "@fachwerk/svws/node";

function usage(): never {
  console.error(`Verwendung:
  fachwerk-extraktor extract <sicherung.sqlite|sicherung.zip> [-o paket.json] [--abschnitt ID] [--salt <wert> | --salt-file <pfad>]
  fachwerk-extraktor diagnose <sicherung.sqlite|sicherung.zip> [-o bericht.json] [--abschnitt ID]

Optionen für Teilgruppen-Bloom-Filter (hmac-v1, empfohlen, mind. ${MIN_TEILGRUPPEN_SALT_LAENGE} Zeichen):
  --salt <wert>        Schulspezifischer Salt direkt übergeben (Priorität 1)
  --salt-file <pfad>   UTF-8-Datei mit schulspezifischem Salt lesen (Priorität 2, bevorzugt)
  FACHWERK_BF_SALT     Umgebungsvariable als Rückfall (Priorität 3)`);
  process.exit(1);
}

function leseSaltDatei(saltFile: string): string {
  try {
    fs.accessSync(saltFile, fs.constants.R_OK);
    const stat = fs.statSync(saltFile);
    if (!stat.isFile()) {
      throw new Error(`Salt-Pfad ist keine reguläre Datei: ${saltFile}`);
    }
    return fs.readFileSync(saltFile, "utf-8").trim();
  } catch (err) {
    if (err instanceof Error && err.message.startsWith("Salt-Pfad ist keine reguläre Datei:")) {
      throw err;
    }
    throw new Error(`Salt-Datei ist nicht lesbar: ${saltFile}`);
  }
}

function ermittleTeilgruppenSalt(
  saltArg: string | undefined,
  saltFile: string | undefined,
  env: NodeJS.ProcessEnv,
): string | undefined {
  if (saltArg !== undefined && saltFile !== undefined) {
    throw new Error("Die Optionen --salt und --salt-file dürfen nicht gleichzeitig verwendet werden.");
  }
  if (saltArg !== undefined) {
    const trimmed = saltArg.trim();
    if (!trimmed) {
      throw new Error(
        `Option --salt darf nicht leer sein (mindestens ${MIN_TEILGRUPPEN_SALT_LAENGE} Zeichen erforderlich).`,
      );
    }
    return validiereTeilgruppenSalt(trimmed);
  }
  if (saltFile !== undefined) {
    const trimmed = leseSaltDatei(saltFile);
    if (!trimmed) {
      throw new Error(
        `Salt-Datei ist leer (mindestens ${MIN_TEILGRUPPEN_SALT_LAENGE} Zeichen erforderlich): ${saltFile}`,
      );
    }
    return validiereTeilgruppenSalt(trimmed);
  }
  const envSalt = env.FACHWERK_BF_SALT?.trim() ?? "";
  if (envSalt.length > 0) {
    return validiereTeilgruppenSalt(envSalt);
  }
  return undefined;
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
  let saltArg: string | undefined;
  let saltFile: string | undefined;

  for (let i = 2; i < args.length; i++) {
    const arg = args[i]!;
    if (arg === "-o") {
      if (i + 1 >= args.length) throw new Error("Option -o erfordert einen Ausgabepfad.");
      outPath = args[++i]!;
    } else if (arg === "--abschnitt") {
      if (i + 1 >= args.length) throw new Error("Option --abschnitt erfordert eine numerische ID.");
      abschnittId = Number.parseInt(args[++i]!, 10);
      if (Number.isNaN(abschnittId)) throw new Error("Option --abschnitt erfordert eine gültige Ganzzahl.");
    } else if (arg === "--salt") {
      if (i + 1 >= args.length) throw new Error("Option --salt erfordert einen Wert.");
      saltArg = args[++i]!;
    } else if (arg.startsWith("--salt=")) {
      saltArg = arg.slice("--salt=".length);
    } else if (arg === "--salt-file") {
      if (i + 1 >= args.length) throw new Error("Option --salt-file erfordert einen Dateipfad.");
      saltFile = args[++i]!;
    } else if (arg.startsWith("--salt-file=")) {
      saltFile = arg.slice("--salt-file=".length);
    } else {
      throw new Error(`Unbekannte Option: ${arg}`);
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

  const teilgruppenSalt = ermittleTeilgruppenSalt(saltArg, saltFile, process.env);
  const paket = await extrahiereAusDateiNode(inputPath, { abschnittId, teilgruppenSalt });
  const target = outPath ?? `${path.basename(inputPath, path.extname(inputPath))}.fachwerk-import.v1.json`;
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, JSON.stringify(paket, null, 2) + "\n", "utf-8");

  const bfInfo =
    paket.teilgruppen_bf_version === "hmac-v1"
      ? `, Teilgruppen-BF: hmac-v1 (Salt-Fingerabdruck ${paket.teilgruppen_bf_salt_fingerprint})`
      : paket.teilgruppen_bf_version === "v0"
        ? `, Teilgruppen-BF: v0 (ohne Salt)`
        : "";
  console.error(
    `Importpaket erzeugt: ${target} (${paket.personen.length} Personen, ${paket.lerngruppen.length} Lerngruppen, SHA-256 ${paket.paket_sha256.slice(0, 12)}…${bfInfo})`,
  );
}

main().catch((err) => {
  console.error(`Fehler: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});

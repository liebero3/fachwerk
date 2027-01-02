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

Optionen für Teilgruppen-Bloom-Filter (hmac-v1, empfohlen, mind. ${MIN_TEILGRUPPEN_SALT_LAENGE} Zeichen; nur für extract):
  --salt <wert>        Schulspezifischer Salt direkt übergeben (Vorrang vor FACHWERK_BF_SALT)
  --salt-file <pfad>   UTF-8-Datei mit schulspezifischem Salt lesen (bevorzugt, Vorrang vor FACHWERK_BF_SALT)
  FACHWERK_BF_SALT     Umgebungsvariable als Rückfall, wenn keine CLI-Salt-Option gesetzt ist
  Hinweis: --salt und --salt-file schließen sich gegenseitig aus.`);
  process.exit(1);
}

function parseAbschnittId(raw: string | undefined): number {
  if (raw === undefined) {
    throw new Error("Option --abschnitt erfordert eine numerische ID.");
  }
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) {
    throw new Error("Option --abschnitt erfordert eine gültige Ganzzahl.");
  }
  return Number.parseInt(trimmed, 10);
}

function validierePfadOption(optionName: string, raw: string | undefined, beschreibung: string): string {
  if (raw === undefined || !raw.trim()) {
    throw new Error(`Option ${optionName} erfordert ${beschreibung}.`);
  }
  if (raw.trimStart().startsWith("-")) {
    throw new Error(`Option ${optionName} erfordert ${beschreibung} (kein Flag mit führendem '-').`);
  }
  return raw;
}

const MAX_SALT_DATEI_BYTES = 4 * 1024;
const BEKANNTE_CLI_FLAGS = ["-h", "--help", "-o", "--out", "--abschnitt", "--salt", "--salt-file"] as const;

function istBekanntesCliFlag(raw: string): boolean {
  const trimmed = raw.trimStart();
  return BEKANNTE_CLI_FLAGS.some((flag) => trimmed === flag || trimmed.startsWith(`${flag}=`));
}

function leseSaltDatei(saltFile: string): string {
  let stat: fs.Stats;
  try {
    fs.accessSync(saltFile, fs.constants.R_OK);
    stat = fs.statSync(saltFile);
  } catch {
    throw new Error("Salt-Datei ist nicht lesbar oder existiert nicht.");
  }
  if (!stat.isFile()) {
    throw new Error("Salt-Pfad ist keine reguläre Datei.");
  }
  if (stat.size > MAX_SALT_DATEI_BYTES) {
    throw new Error(`Salt-Datei ist zu groß (maximal ${MAX_SALT_DATEI_BYTES} Bytes erlaubt).`);
  }
  let bytes: Buffer;
  try {
    bytes = fs.readFileSync(saltFile);
  } catch {
    throw new Error("Salt-Datei ist nicht lesbar oder existiert nicht.");
  }
  if (bytes.includes(0)) {
    throw new Error("Salt-Datei enthält ungültige Binärdaten (Nullbytes nicht zulässig).");
  }
  return bytes.toString("utf-8").trim();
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
    if (!saltFile.trim()) {
      throw new Error("Option --salt-file erfordert einen Dateipfad.");
    }
    const trimmed = leseSaltDatei(saltFile);
    if (!trimmed) {
      throw new Error(
        `Salt-Datei ist leer (mindestens ${MIN_TEILGRUPPEN_SALT_LAENGE} Zeichen erforderlich).`,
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
  if (!cmd || (cmd !== "extract" && cmd !== "diagnose")) {
    usage();
  }

  let inputPath: string | undefined;
  let outPath: string | null = null;
  let abschnittId: number | undefined;
  let saltArg: string | undefined;
  let saltFile: string | undefined;

  for (let i = 1; i < args.length; i++) {
    const arg = args[i]!;
    if (arg === "-h" || arg === "--help") {
      usage();
    } else if (arg === "-o") {
      outPath = validierePfadOption("-o", i + 1 < args.length ? args[++i] : undefined, "einen Ausgabepfad");
    } else if (arg.startsWith("-o=")) {
      outPath = validierePfadOption("-o", arg.slice("-o=".length), "einen Ausgabepfad");
    } else if (arg === "--abschnitt") {
      abschnittId = parseAbschnittId(i + 1 < args.length ? args[++i] : undefined);
    } else if (arg.startsWith("--abschnitt=")) {
      abschnittId = parseAbschnittId(arg.slice("--abschnitt=".length));
    } else if (arg === "--salt") {
      if (i + 1 >= args.length) throw new Error("Option --salt erfordert einen Wert.");
      if (saltArg !== undefined) throw new Error("Option --salt darf nur einmal angegeben werden.");
      const nextArg = args[++i]!;
      if (istBekanntesCliFlag(nextArg)) {
        throw new Error("Option --salt erfordert einen Wert (kein CLI-Flag als nachfolgendes Argument).");
      }
      saltArg = nextArg;
    } else if (arg.startsWith("--salt=")) {
      if (saltArg !== undefined) throw new Error("Option --salt darf nur einmal angegeben werden.");
      saltArg = arg.slice("--salt=".length);
    } else if (arg === "--salt-file") {
      if (saltFile !== undefined) throw new Error("Option --salt-file darf nur einmal angegeben werden.");
      saltFile = validierePfadOption("--salt-file", i + 1 < args.length ? args[++i] : undefined, "einen Dateipfad");
    } else if (arg.startsWith("--salt-file=")) {
      if (saltFile !== undefined) throw new Error("Option --salt-file darf nur einmal angegeben werden.");
      saltFile = validierePfadOption("--salt-file", arg.slice("--salt-file=".length), "einen Dateipfad");
    } else if (arg.startsWith("-")) {
      const eqIdx = arg.indexOf("=");
      const flagName = eqIdx >= 0 ? arg.slice(0, eqIdx) : arg;
      // Kurze rein kleingeschriebene Optionsnamen nur dann nennen, wenn sie keinen direkt angeklebten
      // Salt-Wert enthalten können (bei fehlendem '=' nie bei salt/slat-ähnlichen Eingaben).
      const istHarmloserKurzFlag =
        /^--?[a-z][a-z-]{0,12}$/.test(flagName) && !(eqIdx < 0 && /^--?(?:salt|slat).+/i.test(flagName));
      if (istHarmloserKurzFlag) {
        throw new Error(`Unbekannte Option: ${flagName}`);
      }
      throw new Error(
        "Unbekannte Option (zulässig: -o <pfad>, --abschnitt <id>, --salt <wert>, --salt-file <pfad>, -h/--help).",
      );
    } else {
      if (inputPath !== undefined) {
        throw new Error("Unerwartetes weiteres Positionsargument (es wird genau eine Eingabedatei erwartet).");
      }
      inputPath = arg;
    }
  }

  if (cmd === "diagnose" && (saltArg !== undefined || saltFile !== undefined)) {
    throw new Error("Die Optionen --salt und --salt-file sind nur für den Befehl 'extract' zulässig.");
  }

  if (!inputPath || !inputPath.trim() || inputPath.trimStart().startsWith("-")) {
    throw new Error("Eingabedatei fehlt (erwartet: <sicherung.sqlite|sicherung.zip>).");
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

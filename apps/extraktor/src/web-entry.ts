import {
  berechneSaltFingerabdruck,
  diagnoseAusBytesWasm,
  extrahiereAusBytesWasm,
  MIN_TEILGRUPPEN_SALT_LAENGE,
} from "@fachwerk/svws/browser";

declare const __SQL_WASM_BASE64__: string;

function decodeBase64(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

function downloadBlob(filename: string, content: string, type: string) {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function downloadJson(filename: string, obj: unknown) {
  downloadBlob(filename, JSON.stringify(obj, null, 2) + "\n", "application/json");
}

function erzeugeZufaelligenSaltHex(): string {
  const bytes = new Uint8Array(32);
  globalThis.crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function initOfflineExtraktor() {
  const fileInput = document.getElementById("svws-file") as HTMLInputElement | null;
  const abschnittInput = document.getElementById("abschnitt-id") as HTMLInputElement | null;
  const saltInput = document.getElementById("bf-salt") as HTMLInputElement | null;
  const btnSaltGenerate = document.getElementById("btn-salt-generate") as HTMLButtonElement | null;
  const btnSaltToggle = document.getElementById("btn-salt-toggle") as HTMLButtonElement | null;
  const btnSaltDownload = document.getElementById("btn-salt-download") as HTMLButtonElement | null;
  const saltInfoEl = document.getElementById("salt-info") as HTMLElement | null;
  const btnExtract = document.getElementById("btn-extract") as HTMLButtonElement | null;
  const btnDiagnose = document.getElementById("btn-diagnose") as HTMLButtonElement | null;
  const statusEl = document.getElementById("status") as HTMLElement | null;
  const outputEl = document.getElementById("output") as HTMLPreElement | null;

  if (!fileInput || !btnExtract || !btnDiagnose || !statusEl || !outputEl) return;

  const wasmBinary = decodeBase64(__SQL_WASM_BASE64__);

  const setStatus = (msg: string, isError = false) => {
    statusEl.textContent = msg;
    statusEl.style.color = isError ? "#991b1b" : "#065f46";
  };

  const sperreKnoepfe = (gesperrt: boolean) => {
    btnExtract.disabled = gesperrt;
    btnDiagnose.disabled = gesperrt;
  };

  const aktualisiereSaltAnzeige = () => {
    if (!saltInput || !saltInfoEl) return;
    const trimmed = saltInput.value.trim();
    if (trimmed.length === 0) {
      saltInfoEl.textContent =
        "Kein Salt gesetzt: Teilgruppen-Bloom-Filter werden abwärtskompatibel (v0) erzeugt. Empfohlen: einmalig erzeugen, sicher ablegen und bei jedem Export verwenden.";
      saltInfoEl.style.color = "#475569";
      if (btnSaltDownload) btnSaltDownload.disabled = true;
      return;
    }
    if (trimmed.length < MIN_TEILGRUPPEN_SALT_LAENGE) {
      saltInfoEl.textContent = `Salt zu kurz (${trimmed.length} Zeichen – mindestens ${MIN_TEILGRUPPEN_SALT_LAENGE} Zeichen erforderlich).`;
      saltInfoEl.style.color = "#991b1b";
      if (btnSaltDownload) btnSaltDownload.disabled = true;
      return;
    }
    const fp = berechneSaltFingerabdruck(trimmed);
    saltInfoEl.textContent = `HMAC-SHA256 aktiv (hmac-v1) · Salt-Fingerabdruck: ${fp} (nur dieser Fingerabdruck landet im Importpaket, niemals der Klartext-Salt).`;
    saltInfoEl.style.color = "#065f46";
    if (btnSaltDownload) btnSaltDownload.disabled = false;
  };

  saltInput?.addEventListener("input", aktualisiereSaltAnzeige);

  btnSaltGenerate?.addEventListener("click", () => {
    if (!saltInput) return;
    saltInput.value = erzeugeZufaelligenSaltHex();
    aktualisiereSaltAnzeige();
    setStatus(
      "Zufälliger 256-Bit-Salt lokal im Browser erzeugt. Bitte mit „Salt lokal sichern“ ablegen und für künftige Exporte aufbewahren.",
    );
  });

  btnSaltToggle?.addEventListener("click", () => {
    if (!saltInput || !btnSaltToggle) return;
    const verborgen = saltInput.type === "password";
    saltInput.type = verborgen ? "text" : "password";
    btnSaltToggle.textContent = verborgen ? "Verbergen" : "Anzeigen";
  });

  btnSaltDownload?.addEventListener("click", () => {
    if (!saltInput) return;
    const trimmed = saltInput.value.trim();
    if (trimmed.length < MIN_TEILGRUPPEN_SALT_LAENGE) {
      setStatus(
        `Salt ist zu kurz zum Sichern (mindestens ${MIN_TEILGRUPPEN_SALT_LAENGE} Zeichen erforderlich).`,
        true,
      );
      return;
    }
    const fp = berechneSaltFingerabdruck(trimmed);
    downloadBlob(`fachwerk-teilgruppen-salt-${fp}.txt`, `${trimmed}\n`, "text/plain;charset=utf-8");
    setStatus(`Salt lokal gespeichert (Fingerabdruck ${fp}). Datei sicher im Verwaltungsnetz aufbewahren.`);
  });

  aktualisiereSaltAnzeige();

  async function run(mode: "extract" | "diagnose") {
    const file = fileInput?.files?.[0];
    if (!file) {
      setStatus("Bitte zuerst eine SVWS-Sicherung (.sqlite oder .zip) auswählen.", true);
      return;
    }
    sperreKnoepfe(true);
    setStatus("Verarbeite vollständig lokal im Arbeitsspeicher (ohne Netzverbindung)…");
    outputEl!.textContent = "";
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const eingabe = Number.parseInt(abschnittInput?.value ?? "", 10);
      const abschnittId = Number.isNaN(eingabe) ? undefined : eingabe;
      if (mode === "diagnose") {
        const bericht = await diagnoseAusBytesWasm(bytes, { abschnittId, wasmBinary });
        outputEl!.textContent = JSON.stringify(bericht, null, 2);
        setStatus(
          `Anonymer Diagnosebericht erstellt (Revision ${bericht.svws_revision ?? "?"}, ${bericht.zaehlungen.lehrkraefte_im_abschnitt} Lehrkräfte im Abschnitt).`,
        );
        downloadJson("fachwerk-diagnose.v1.json", bericht);
      } else {
        const saltRoh = saltInput?.value.trim() ?? "";
        const teilgruppenSalt = saltRoh.length > 0 ? saltRoh : undefined;
        const paket = await extrahiereAusBytesWasm(bytes, { abschnittId, wasmBinary, teilgruppenSalt });
        const summary = {
          schule: paket.schule,
          abschnitt: paket.abschnitt,
          personen: paket.personen.length,
          kapazitaeten: paket.kapazitaeten.length,
          faecher: paket.faecher.length,
          lerngruppen: paket.lerngruppen.length,
          anrechnungen: paket.anrechnungen.length,
          warnungen: paket.warnungen.length,
          ...(paket.teilgruppen_bf_version ? { teilgruppen_bf_version: paket.teilgruppen_bf_version } : {}),
          ...(paket.teilgruppen_bf_salt_fingerprint
            ? { teilgruppen_bf_salt_fingerprint: paket.teilgruppen_bf_salt_fingerprint }
            : {}),
          paket_sha256: paket.paket_sha256,
        };
        outputEl!.textContent = JSON.stringify(summary, null, 2);
        const fname = `fachwerk-import-${paket.abschnitt.halbjahr.replace("/", "-")}.v1.json`;
        downloadJson(fname, paket);
        const bfHinweis =
          paket.teilgruppen_bf_version === "hmac-v1"
            ? `, Teilgruppen-BF hmac-v1 (${paket.teilgruppen_bf_salt_fingerprint})`
            : paket.teilgruppen_bf_version === "v0"
              ? ", Teilgruppen-BF v0 (ohne Salt)"
              : "";
        setStatus(
          `Importpaket erzeugt und heruntergeladen: ${fname} (SHA-256 ${paket.paket_sha256.slice(0, 12)}…${bfHinweis}).`,
        );
      }
    } catch (err) {
      setStatus(`Fehler: ${err instanceof Error ? err.message : String(err)}`, true);
    } finally {
      sperreKnoepfe(false);
    }
  }

  btnExtract.addEventListener("click", () => void run("extract"));
  btnDiagnose.addEventListener("click", () => void run("diagnose"));
}

if (typeof document !== "undefined") {
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initOfflineExtraktor);
  } else {
    initOfflineExtraktor();
  }
}

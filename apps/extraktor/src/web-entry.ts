import { diagnoseAusBytesWasm, extrahiereAusBytesWasm } from "@fachwerk/svws/browser";

declare const __SQL_WASM_BASE64__: string;

function decodeBase64(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

function downloadJson(filename: string, obj: unknown) {
  const blob = new Blob([JSON.stringify(obj, null, 2) + "\n"], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function initOfflineExtraktor() {
  const fileInput = document.getElementById("svws-file") as HTMLInputElement | null;
  const abschnittInput = document.getElementById("abschnitt-id") as HTMLInputElement | null;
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

  const getAbschnittId = (): number | undefined => {
    const raw = abschnittInput?.value.trim() ?? "";
    if (!raw) return undefined;
    const n = Number.parseInt(raw, 10);
    return Number.isFinite(n) ? n : undefined;
  };

  async function run(mode: "extract" | "diagnose") {
    const file = fileInput?.files?.[0];
    if (!file) {
      setStatus("Bitte zuerst eine SVWS-Sicherung (.sqlite oder .zip) auswählen.", true);
      return;
    }
    btnExtract!.disabled = true;
    btnDiagnose!.disabled = true;
    setStatus("Verarbeite vollständig lokal im Arbeitsspeicher (ohne Netzverbindung)…");
    outputEl!.textContent = "";
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const abschnittId = getAbschnittId();
      if (mode === "diagnose") {
        const bericht = await diagnoseAusBytesWasm(bytes, { abschnittId, wasmBinary });
        outputEl!.textContent = JSON.stringify(bericht, null, 2);
        setStatus(
          `Anonymer Diagnosebericht erstellt (Revision ${bericht.svws_revision ?? "?"}, ${bericht.zaehlungen.lehrkraefte_im_abschnitt} Lehrkräfte im Abschnitt).`,
        );
        downloadJson("fachwerk-diagnose.v1.json", bericht);
      } else {
        const paket = await extrahiereAusBytesWasm(bytes, { abschnittId, wasmBinary });
        const summary = {
          schule: paket.schule,
          abschnitt: paket.abschnitt,
          personen: paket.personen.length,
          kapazitaeten: paket.kapazitaeten.length,
          faecher: paket.faecher.length,
          lerngruppen: paket.lerngruppen.length,
          anrechnungen: paket.anrechnungen.length,
          warnungen: paket.warnungen.length,
          paket_sha256: paket.paket_sha256,
        };
        outputEl!.textContent = JSON.stringify(summary, null, 2);
        const fname = `fachwerk-import-${paket.abschnitt.halbjahr.replace("/", "-")}.v1.json`;
        downloadJson(fname, paket);
        setStatus(`Importpaket erzeugt und heruntergeladen: ${fname} (SHA-256 ${paket.paket_sha256.slice(0, 12)}…).`);
      }
    } catch (err) {
      setStatus(`Fehler: ${err instanceof Error ? err.message : String(err)}`, true);
    } finally {
      btnExtract!.disabled = false;
      btnDiagnose!.disabled = false;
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

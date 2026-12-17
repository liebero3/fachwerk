"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { formatHours } from "@fachwerk/schema/client";
import type {
  AufgabenGvpWorkspaceDaten,
  GvpAufgabeKnoten,
  GvpTabellenZeileGeparst,
} from "@fachwerk/fach";
import { GvpAusgabeUndFassungenPanel } from "./GvpAusgabeUndFassungenPanel";

const GVP_BEREICHE = [
  "1.1 Schulleitung",
  "1.2 Fachbereichskoordination",
  "1.3 Stufenkoordination",
  "1.4 Büchereien/Sammlungen",
  "1.5 Fächerübergreifende Schwerpunkte",
  "2 Schulspezifische Schwerpunkte",
  "Weitere: Gremien und Wahlämter",
] as const;

const AUFGABE_ARTEN = [
  "Funktion",
  "Beauftragung mit Rechtspflicht",
  "Klassenleitung",
  "organisatorische Sonderaufgabe",
  "pädagogische Sonderaufgabe",
  "AG",
  "Anrechnung",
] as const;

const FUNKTIONSARTEN = [
  "Schulleitungsmitglied",
  "Funktionsstelle mit genehmigtem Aufgabenkatalog",
  "Beförderungsamt",
  "dauerhaft übertragen",
  "schriftlich bestellt",
  "Wahlamt",
  "extern/Träger",
] as const;

const HERKUNFT_ARTEN = [
  "Rechtspflicht",
  "Schulprogramm",
  "Organisation",
  "Gremium",
] as const;

const ANRECHNUNG_TOEPFE = [
  "Anrechnungsstunden der Schule",
  "Leitungszeit",
  "zweckgebunden",
] as const;

type TabId =
  | "baum"
  | "klassenleitungen"
  | "anrechnungen"
  | "schulprogramm"
  | "fristen"
  | "pruefliste"
  | "einfuegen"
  | "ausgabe";

type FilterId =
  | "alle"
  | "unbesetzt"
  | "allein"
  | "ohne_vertretung"
  | "ohne_zweite_qual"
  | "rechtspflicht"
  | "schulprogramm"
  | "inaktiv";

const VALID_TABS: readonly TabId[] = [
  "baum",
  "klassenleitungen",
  "anrechnungen",
  "schulprogramm",
  "fristen",
  "pruefliste",
  "einfuegen",
  "ausgabe",
];

const VALID_FILTERS: readonly FilterId[] = [
  "alle",
  "unbesetzt",
  "allein",
  "ohne_vertretung",
  "ohne_zweite_qual",
  "rechtspflicht",
  "schulprogramm",
  "inaktiv",
];

export function AufgabenGvpWorkspace({
  initialWorkspace,
  istVariante,
  initialAufgabeId,
  initialTab,
  initialFilter,
}: {
  initialWorkspace: AufgabenGvpWorkspaceDaten;
  istVariante: boolean;
  initialAufgabeId: string | null;
  initialTab: string;
  initialFilter: string;
}) {
  const [ws, setWs] = useState<AufgabenGvpWorkspaceDaten>(initialWorkspace);
  const [tab, setTab] = useState<TabId>(
    VALID_TABS.includes(initialTab as TabId) ? (initialTab as TabId) : "baum",
  );
  const [filter, setFilter] = useState<FilterId>(
    VALID_FILTERS.includes(initialFilter as FilterId) ? (initialFilter as FilterId) : "alle",
  );
  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(
    initialAufgabeId ?? initialWorkspace.bereiche[0]?.aufgaben[0]?.aufgabe_id ?? null,
  );
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const readOnly = ws.schreibgeschuetzt || istVariante;

  const alleKnoten = useMemo(
    () => [...ws.bereiche.flatMap((b) => b.aufgaben), ...ws.inaktive_aufgaben],
    [ws],
  );
  const selectedAufgabe = useMemo(
    () => alleKnoten.find((a) => a.aufgabe_id === selectedId) ?? null,
    [alleKnoten, selectedId],
  );

  // Neu-/Bearbeiten-Formular für Aufgaben
  const [editMode, setEditMode] = useState<"none" | "new" | "edit">("none");
  const [fBezeichnung, setFBezeichnung] = useState("");
  const [fArt, setFArt] = useState<string>("organisatorische Sonderaufgabe");
  const [fFunktionsart, setFFunktionsart] = useState<string>("dauerhaft übertragen");
  const [fBereich, setFBereich] = useState<string>("2 Schulspezifische Schwerpunkte");
  const [fBeschreibung, setFBeschreibung] = useState("");
  const [fUebergeordnet, setFUebergeordnet] = useState("");
  const [fZielId, setFZielId] = useState("");
  const [fFundstelle, setFFundstelle] = useState("");
  const [fBesetzungDurch, setFBesetzungDurch] = useState("Schulleitung");
  const [fHerkunft, setFHerkunft] = useState<string>("Organisation");
  const [fSollPers, setFSollPers] = useState("1");
  const [fSollVert, setFSollVert] = useState("0");
  const [fAnrVorg, setFAnrVorg] = useState("0");
  const [fAnrAus, setFAnrAus] = useState("Anrechnungsstunden der Schule");
  const [fVorausIds, setFVorausIds] = useState<string[]>([]);

  // Träger hinzufügen
  const [tPersonId, setTPersonId] = useState("");
  const [tRolle, setTRolle] = useState("Leitung");
  const [tDetail, setTDetail] = useState("");
  const [tAnr, setTAnr] = useState("0");
  const [tTopf, setTTopf] = useState("Anrechnungsstunden der Schule");
  const [tEndetAm, setTEndetAm] = useState("");

  // Unterjähriger Wechsel ab Datum
  const [wechselEinsatzId, setWechselEinsatzId] = useState<string | null>(null);
  const [wechselPersonId, setWechselPersonId] = useState("");
  const [wechselDatum, setWechselDatum] = useState("");

  // Besetzungsvorgang
  const [bvStatus, setBvStatus] = useState<"in_ausschreibung" | "uebergabe_laeuft">("in_ausschreibung");
  const [bvAusschr, setBvAusschr] = useState("");
  const [bvBesetztAb, setBvBesetztAb] = useState("");
  const [bvUebergabeBis, setBvUebergabeBis] = useState("");
  const [bvNotiz, setBvNotiz] = useState("");

  // Topf-Budgets
  const [budgetSchule, setBudgetSchule] = useState((ws.plan.anrechnungskontingent_ch / 100).toString());
  const [budgetLeitung, setBudgetLeitung] = useState((ws.plan.leitungszeit_ch / 100).toString());

  // Neues Schulprogrammziel
  const [spBez, setSpBez] = useState("");
  const [spBeschl, setSpBeschl] = useState("");
  const [spBis, setSpBis] = useState("");

  // Tabellen-Einfügen
  const [pasteText, setPasteText] = useState(
    "Bezeichnung\tBereich\tKürzel\tRolle\tAnrechnung\tTopf\tHerkunft\tFundstelle\n",
  );
  const [pastePreview, setPastePreview] = useState<GvpTabellenZeileGeparst[] | null>(null);

  // Klassenleitung schnell eintragen
  const [klKlasse, setKlKlasse] = useState("");
  const [klPersonId, setKlPersonId] = useState("");
  const [klRolle, setKlRolle] = useState("Leitung");

  async function reloadWorkspace(selectAufgabeId?: string) {
    const res = await fetch(`/api/aufgaben?plan=${encodeURIComponent(ws.plan.plan_id)}`);
    const json = (await res.json()) as { ok?: boolean; workspace?: AufgabenGvpWorkspaceDaten; error?: string };
    if (res.ok && json.ok && json.workspace) {
      setWs(json.workspace);
      setBudgetSchule((json.workspace.plan.anrechnungskontingent_ch / 100).toString());
      setBudgetLeitung((json.workspace.plan.leitungszeit_ch / 100).toString());
      if (selectAufgabeId) setSelectedId(selectAufgabeId);
    }
  }

  async function postAktion(body: Record<string, unknown>, successMsg?: string, nextSelectId?: string) {
    setBusy(true);
    setMsg(null);
    setErr(null);
    try {
      const res = await fetch("/api/aufgaben", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const json = (await res.json()) as Record<string, unknown>;
      if (!res.ok || !json.ok) {
        setErr(String(json.error ?? "Aktion fehlgeschlagen."));
        return null;
      }
      if (successMsg) setMsg(successMsg);
      await reloadWorkspace(nextSelectId ?? (typeof json.aufgabe_id === "string" ? json.aufgabe_id : undefined));
      return json;
    } finally {
      setBusy(false);
    }
  }

  function openNewAufgabe() {
    setEditMode("new");
    setFBezeichnung("");
    setFArt("organisatorische Sonderaufgabe");
    setFFunktionsart("dauerhaft übertragen");
    setFBereich("2 Schulspezifische Schwerpunkte");
    setFBeschreibung("");
    setFUebergeordnet("");
    setFZielId("");
    setFFundstelle("");
    setFBesetzungDurch("Schulleitung");
    setFHerkunft("Organisation");
    setFSollPers("1");
    setFSollVert("0");
    setFAnrVorg("0");
    setFAnrAus("Anrechnungsstunden der Schule");
    setFVorausIds([]);
  }

  function openEditAufgabe(a: GvpAufgabeKnoten) {
    setEditMode("edit");
    setFBezeichnung(a.bezeichnung);
    setFArt(a.art);
    setFFunktionsart(a.funktionsart ?? "");
    setFBereich(a.gvp_bereich ?? "");
    setFBeschreibung(a.aufgabenbeschreibung ?? "");
    setFUebergeordnet(a.uebergeordnete_aufgabe_id ?? "");
    setFZielId(a.ziel_id ?? "");
    setFFundstelle(a.fundstelle ?? "");
    setFBesetzungDurch(a.besetzung_durch ?? "Schulleitung");
    setFHerkunft(a.herkunft || "Organisation");
    setFSollPers(a.soll_personen !== null ? String(a.soll_personen) : "");
    setFSollVert(a.soll_vertretung !== null ? String(a.soll_vertretung) : "");
    setFAnrVorg((a.anrechnung_vorgesehen_ch / 100).toString());
    setFAnrAus(a.anrechnung_aus ?? "Anrechnungsstunden der Schule");
    setFVorausIds(a.voraussetzungen.map((v) => v.qualifikation_id));
  }

  async function handleSaveAufgabe(e: React.FormEvent) {
    e.preventDefault();
    const res = await postAktion(
      {
        aktion: "speichere_aufgabe",
        aufgabe_id: editMode === "edit" ? selectedAufgabe?.aufgabe_id : null,
        plan_id: ws.plan.plan_id,
        erwartete_version: editMode === "edit" ? selectedAufgabe?.version : undefined,
        bezeichnung: fBezeichnung,
        art: fArt,
        funktionsart: fFunktionsart || null,
        gvp_bereich: fBereich || null,
        gvp_sortierung: editMode === "edit" ? (selectedAufgabe?.gvp_sortierung ?? null) : null,
        aufgabenbeschreibung: fBeschreibung || null,
        uebergeordnete_aufgabe_id: fUebergeordnet || null,
        ziel_id: fZielId || null,
        fundstelle: fFundstelle || null,
        besetzung_durch: fBesetzungDurch || null,
        aktiv: editMode === "edit" ? (selectedAufgabe?.aktiv ?? true) : true,
        herkunft: fHerkunft,
        soll_personen: fSollPers === "" ? null : Number.parseInt(fSollPers, 10),
        soll_vertretung: fSollVert === "" ? null : Number.parseInt(fSollVert, 10),
        anrechnung_vorgesehen_std: Number.parseFloat(fAnrVorg.replace(",", ".")) || 0,
        anrechnung_aus: fAnrAus || null,
        voraussetzung_ids: fVorausIds,
      },
      editMode === "edit" ? "Aufgabe gespeichert." : "Neue Aufgabe angelegt.",
    );
    if (res) setEditMode("none");
  }

  async function handleToggleAktiv(a: GvpAufgabeKnoten) {
    await postAktion(
      {
        aktion: "setze_aufgabe_aktiv",
        aufgabe_id: a.aufgabe_id,
        plan_id: ws.plan.plan_id,
        aktiv: !a.aktiv,
        erwartete_version: a.version,
      },
      a.aktiv
        ? `Aufgabe „${a.bezeichnung}“ deaktiviert (Einsatzgeschichte bleibt erhalten).`
        : `Aufgabe „${a.bezeichnung}“ wieder aktiviert.`,
    );
  }

  async function handleAddTraeger(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedAufgabe || !tPersonId) return;
    const res = await postAktion(
      {
        aktion: "speichere_einsatz",
        plan_id: ws.plan.plan_id,
        aufgabe_id: selectedAufgabe.aufgabe_id,
        person_id: tPersonId,
        rolle: tRolle,
        detail: tDetail,
        anrechnungsstunden_std: Number.parseFloat(tAnr.replace(",", ".")) || 0,
        anrechnung_aus: tTopf || null,
        beginnt_am: null,
        endet_am: tEndetAm || null,
      },
      "Zuständigkeit eingetragen.",
      selectedAufgabe.aufgabe_id,
    );
    if (res) {
      setTPersonId("");
      setTDetail("");
      setTAnr("0");
      setTEndetAm("");
    }
  }

  async function handleWechselAbDatum(e: React.FormEvent) {
    e.preventDefault();
    if (!wechselEinsatzId || !wechselPersonId || !wechselDatum) return;
    const res = await postAktion(
      {
        aktion: "wechsel_ab_datum",
        einsatz_id: wechselEinsatzId,
        nachfolge_person_id: wechselPersonId,
        ab_datum: wechselDatum,
      },
      undefined,
      selectedAufgabe?.aufgabe_id,
    );
    if (res) {
      const partnerHinweis =
        res.partner_nachgezogen === true
          ? " Partner-Halbjahr wurde automatisch nachgezogen."
          : ws.plan.partner_plan_id && ws.plan.partner_gilt_ab
            ? " Hinweis: Partner-Halbjahr wurde nicht automatisch verändert (bitte dort prüfen)."
            : "";
      setMsg(`Unterjähriger Wechsel zum ${wechselDatum} eingetragen.${partnerHinweis}`);
      setWechselEinsatzId(null);
      setWechselPersonId("");
      setWechselDatum("");
    }
  }

  const gefilterteBereiche = useMemo(() => {
    const q = query.trim().toLowerCase();
    const matches = (k: GvpAufgabeKnoten) => {
      if (filter === "unbesetzt" && !k.zustaende.unbesetzt) return false;
      if (filter === "allein" && !k.zustaende.allein_besetzt) return false;
      if (filter === "ohne_vertretung" && !k.zustaende.ohne_vertretung) return false;
      if (filter === "ohne_zweite_qual" && !k.zustaende.ohne_zweite_qualifizierte_person) return false;
      if (filter === "rechtspflicht" && k.herkunft !== "Rechtspflicht" && k.art !== "Beauftragung mit Rechtspflicht") {
        return false;
      }
      if (filter === "schulprogramm" && !k.ziel_id) return false;
      if (!q) return true;
      return (
        k.bezeichnung.toLowerCase().includes(q) ||
        (k.gvp_bereich ?? "").toLowerCase().includes(q) ||
        (k.fundstelle ?? "").toLowerCase().includes(q) ||
        k.traeger.some((t) => `${t.kuerzel} ${t.name}`.toLowerCase().includes(q))
      );
    };

    if (filter === "inaktiv") {
      return [
        {
          bereich: "Inaktive / archivierte Aufgaben",
          aufgaben: ws.inaktive_aufgaben.filter((k) =>
            !q ? true : k.bezeichnung.toLowerCase().includes(q),
          ),
          summe_anrechnung_vorgesehen_ch: 0,
          summe_anrechnung_vergeben_ch: 0,
          unbesetzt_anzahl: 0,
        },
      ];
    }

    return ws.bereiche
      .map((b) => ({ ...b, aufgaben: b.aufgaben.filter(matches) }))
      .filter((b) => b.aufgaben.length > 0);
  }, [ws, filter, query]);

  return (
    <div className="space-y-4">
      {/* Kopfzeile mit primärem GVP-Ausgabe-Knopf */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900">Aufgaben & Geschäftsverteilungsplan (GVP)</h1>
          <p className="mt-1 text-sm text-slate-600">
            Planstand <strong>{ws.plan.halbjahr}</strong> ({ws.plan.art}) · {ws.zaehler.gesamt_aktiv} aktive Aufgaben ·{" "}
            {ws.zaehler.unbesetzt} unbesetzt · {ws.zaehler.allein_besetzt} allein besetzt ·{" "}
            {ws.zaehler.ohne_vertretung} ohne Vertretung · {ws.zaehler.ohne_zweite_qualifizierte_person} ohne 2.
            qualifizierte Person
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          {!readOnly && (
            <button
              type="button"
              onClick={() => {
                setTab("baum");
                openNewAufgabe();
              }}
              className="rounded border border-slate-300 bg-white px-3 py-1.5 font-medium text-slate-800 hover:bg-slate-50"
            >
              + Neue Aufgabe
            </button>
          )}
          <button
            type="button"
            onClick={() => setTab("ausgabe")}
            className="rounded bg-slate-900 px-3.5 py-1.5 font-semibold text-white hover:bg-slate-800"
          >
            GVP prüfen & ausgeben ({ws.vorab_pruefung.length})
          </button>
        </div>
      </div>

      {msg && (
        <div role="status" className="rounded-lg border border-emerald-300 bg-emerald-50 px-4 py-2 text-xs text-emerald-950">
          {msg}
        </div>
      )}
      {err && (
        <div role="alert" className="rounded-lg border border-red-300 bg-red-50 px-4 py-2 text-xs text-red-950">
          {err}
        </div>
      )}

      {/* Reiterleiste nach UI/UX 4.4 */}
      <div className="flex flex-wrap gap-1 border-b border-slate-200 pb-2 text-xs" role="tablist">
        {(
          [
            ["baum", `GVP-Baum & Aufgabenblatt (${ws.zaehler.gesamt_aktiv})`],
            ["klassenleitungen", `Klassenleitungen (${ws.klassenleitungen.ist_klassen_mit_leitung}/${ws.klassenleitungen.soll_klassen_aus_geruest || ws.klassenleitungen.zeilen.length})`],
            ["anrechnungen", "Anrechnungsbilanz je Topf"],
            ["schulprogramm", `Schulprogramm-Deckung (${ws.schulprogramm.length})`],
            ["fristen", `Fristen & Fortbildung (${ws.fristen.length})`],
            ["pruefliste", `Rechtliche Prüfliste (${ws.pruefliste.filter((p) => p.status === "fehlt").length} offen)`],
            ["einfuegen", "Tabellen-Einfügen (GVP)"],
            ["ausgabe", `GVP-Ausgabe & Fassungen (${ws.fassungen.length})`],
          ] as Array<[TabId, string]>
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            onClick={() => setTab(id)}
            className={`rounded px-2.5 py-1.5 font-medium ${
              tab === id
                ? "bg-slate-900 text-white"
                : "text-slate-700 hover:bg-slate-100"
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* TAB 1: GVP-Baum & Aufgabenblatt */}
      {tab === "baum" && (
        <div className="space-y-3">
          {/* Kompakte Filter-Chips (UI/UX 4.4) */}
          <div className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-200 bg-white p-2.5">
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Aufgabe, Bereich, Fundstelle oder Kürzel…"
              aria-label="Aufgaben filtern"
              className="w-60 rounded border border-slate-300 px-2.5 py-1 text-xs"
            />
            {(
              [
                ["alle", `Alle (${ws.zaehler.gesamt_aktiv})`],
                ["unbesetzt", `Unbesetzt (${ws.zaehler.unbesetzt})`],
                ["allein", `Allein besetzt (${ws.zaehler.allein_besetzt})`],
                ["ohne_vertretung", `Ohne Vertretung (${ws.zaehler.ohne_vertretung})`],
                ["ohne_zweite_qual", `Ohne 2. qual. Person (${ws.zaehler.ohne_zweite_qualifizierte_person})`],
                ["rechtspflicht", `Rechtspflicht (${ws.zaehler.rechtspflicht})`],
                ["schulprogramm", `Schulprogramm (${ws.zaehler.schulprogramm})`],
                ...(ws.zaehler.inaktiv > 0 ? ([["inaktiv", `Inaktiv (${ws.zaehler.inaktiv})`]] as const) : []),
              ] as ReadonlyArray<readonly [FilterId, string]>
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setFilter(id)}
                className={`rounded px-2 py-1 text-xs font-medium ${
                  filter === id
                    ? "bg-slate-900 text-white"
                    : "border border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="grid gap-4 lg:grid-cols-12">
            {/* Links: Hierarchischer GVP-Baum */}
            <div className="space-y-3 lg:col-span-5">
              {gefilterteBereiche.length === 0 ? (
                <div className="rounded-lg border border-slate-200 bg-white p-4 text-xs text-slate-500">
                  Keine Aufgaben für den gewählten Filter gefunden.
                </div>
              ) : (
                gefilterteBereiche.map((b) => (
                  <div key={b.bereich} className="rounded-lg border border-slate-200 bg-white overflow-hidden">
                    <div className="flex items-center justify-between bg-slate-50 px-3 py-2 border-b border-slate-200">
                      <h2 className="text-xs font-semibold text-slate-900">{b.bereich}</h2>
                      <span className="font-mono text-[11px] text-slate-500">
                        {b.aufgaben.length} Aufg. · {formatHours(b.summe_anrechnung_vergeben_ch)} Std.
                      </span>
                    </div>
                    <ul className="divide-y divide-slate-100">
                      {b.aufgaben.map((k, idx) => {
                        const isSel = selectedId === k.aufgabe_id && editMode !== "new";
                        const statusSymbol = k.zustaende.unbesetzt
                          ? { sym: "▲", cls: "text-red-700", title: "Unbesetzt (N. N.)" }
                          : k.zustaende.ohne_zweite_qualifizierte_person || k.zustaende.ohne_vertretung
                            ? { sym: "●", cls: "text-amber-700", title: "Ohne Vertretung / 2. qual. Person" }
                            : k.zustaende.allein_besetzt
                              ? { sym: "◐", cls: "text-blue-700", title: "Allein besetzt" }
                              : { sym: "✓", cls: "text-emerald-700", title: "Besetzt" };

                        return (
                          <li
                            key={k.aufgabe_id}
                            className={`flex items-start justify-between gap-2 px-3 py-2 text-xs cursor-pointer ${
                              isSel ? "bg-blue-50/80" : "hover:bg-slate-50"
                            }`}
                            onClick={() => {
                              setSelectedId(k.aufgabe_id);
                              setEditMode("none");
                            }}
                          >
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5">
                                <span className={`font-bold ${statusSymbol.cls}`} title={statusSymbol.title}>
                                  {statusSymbol.sym}
                                </span>
                                <span className="font-medium text-slate-900 truncate">{k.bezeichnung}</span>
                                {k.ist_wahlamt && (
                                  <span className="rounded bg-slate-100 px-1 py-0.5 text-[10px] text-slate-600">
                                    Wahl
                                  </span>
                                )}
                              </div>
                              <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[11px] text-slate-500">
                                <span>
                                  {(() => {
                                    const aktivTr = k.traeger.filter((t) => t.wirksam_am_stichtag);
                                    if (aktivTr.length === 0) return "N. N.";
                                    return (
                                      aktivTr.map((t) => t.kuerzel).slice(0, 4).join(", ") +
                                      (aktivTr.length > 4 ? ` (+${aktivTr.length - 4})` : "")
                                    );
                                  })()}
                                </span>
                                {k.zustaende.unbesetzt && k.nn_rueckfall && (
                                  <span className="text-red-800">
                                    Rückfall: {k.nn_rueckfall.traeger_text}
                                  </span>
                                )}
                                {k.uebergeordnete_bezeichnung && !k.zustaende.unbesetzt && (
                                  <span className="truncate max-w-44">↑ {k.uebergeordnete_bezeichnung}</span>
                                )}
                              </div>
                            </div>
                            <div className="flex shrink-0 items-center gap-1.5">
                              <div className="text-right font-mono text-[11px] text-slate-600">
                                <div>
                                  {k.ist_personen}/{k.soll_personen ?? "–"}
                                </div>
                                {k.anrechnung_vergeben_ch > 0 && (
                                  <div className="text-[10px] text-slate-500">
                                    {formatHours(k.anrechnung_vergeben_ch)} Std.
                                  </div>
                                )}
                              </div>
                              {!readOnly && filter !== "inaktiv" && (
                                <div
                                  className="flex flex-col"
                                  onClick={(e) => e.stopPropagation()}
                                >
                                  <button
                                    type="button"
                                    disabled={busy || idx === 0}
                                    title="Nach oben"
                                    onClick={() =>
                                      postAktion({
                                        aktion: "verschiebe_sortierung",
                                        aufgabe_id: k.aufgabe_id,
                                        plan_id: ws.plan.plan_id,
                                        richtung: "hoch",
                                      })
                                    }
                                    className="px-1 text-[10px] text-slate-500 hover:text-slate-900 disabled:opacity-25"
                                  >
                                    ▲
                                  </button>
                                  <button
                                    type="button"
                                    disabled={busy || idx === b.aufgaben.length - 1}
                                    title="Nach unten"
                                    onClick={() =>
                                      postAktion({
                                        aktion: "verschiebe_sortierung",
                                        aufgabe_id: k.aufgabe_id,
                                        plan_id: ws.plan.plan_id,
                                        richtung: "runter",
                                      })
                                    }
                                    className="px-1 text-[10px] text-slate-500 hover:text-slate-900 disabled:opacity-25"
                                  >
                                    ▼
                                  </button>
                                </div>
                              )}
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                ))
              )}
            </div>

            {/* Rechts: Aufgabenblatt oder Bearbeitungsformular */}
            <div className="lg:col-span-7">
              {editMode !== "none" ? (
                <form
                  onSubmit={handleSaveAufgabe}
                  className="rounded-lg border border-slate-200 bg-white p-4 space-y-3 text-xs"
                >
                  <div className="flex items-center justify-between">
                    <h2 className="text-base font-semibold text-slate-900">
                      {editMode === "new" ? "Neue Aufgabe anlegen" : `Aufgabe bearbeiten: ${selectedAufgabe?.bezeichnung}`}
                    </h2>
                    <button
                      type="button"
                      onClick={() => setEditMode("none")}
                      className="rounded border border-slate-300 px-2 py-1 text-xs text-slate-600"
                    >
                      Abbrechen
                    </button>
                  </div>

                  <div className="grid gap-3 sm:grid-cols-2">
                    {editMode === "edit" && selectedAufgabe?.fuehrende_quelle === "SVWS" && (
                      <div className="sm:col-span-2 rounded border border-amber-300 bg-amber-50 px-3 py-2 text-[11px] text-amber-950">
                        Diese Aufgabe wird im SVWS geführt. Bezeichnung, Aufgabenart und Deaktivierung sind
                        planübergreifend gesperrt; GVP-Bereich, Beschreibung, Fundstelle und Bedarf können im Werkzeug gepflegt werden.
                      </div>
                    )}
                    <label className="block sm:col-span-2">
                      <span className="font-medium text-slate-700">Bezeichnung *</span>
                      <input
                        required
                        disabled={editMode === "edit" && selectedAufgabe?.fuehrende_quelle === "SVWS"}
                        value={fBezeichnung}
                        onChange={(e) => setFBezeichnung(e.target.value)}
                        className="mt-1 w-full rounded border border-slate-300 px-2.5 py-1.5 text-sm disabled:bg-slate-100 disabled:text-slate-500"
                      />
                    </label>
                    <label className="block">
                      <span className="font-medium text-slate-700">GVP-Bereich (BASS 21-02 Nr. 7)</span>
                      <select
                        value={fBereich}
                        onChange={(e) => setFBereich(e.target.value)}
                        className="mt-1 w-full rounded border border-slate-300 bg-white px-2 py-1.5"
                      >
                        <option value="">(ohne Bereich)</option>
                        {GVP_BEREICHE.map((b) => (
                          <option key={b} value={b}>{b}</option>
                        ))}
                      </select>
                    </label>
                    <label className="block">
                      <span className="font-medium text-slate-700">Funktionsart</span>
                      <select
                        value={fFunktionsart}
                        onChange={(e) => setFFunktionsart(e.target.value)}
                        className="mt-1 w-full rounded border border-slate-300 bg-white px-2 py-1.5"
                      >
                        <option value="">(keine)</option>
                        {FUNKTIONSARTEN.map((fa) => (
                          <option key={fa} value={fa}>{fa}</option>
                        ))}
                      </select>
                    </label>
                    <label className="block">
                      <span className="font-medium text-slate-700">Aufgabenart</span>
                      <select
                        disabled={editMode === "edit" && selectedAufgabe?.fuehrende_quelle === "SVWS"}
                        value={fArt}
                        onChange={(e) => setFArt(e.target.value)}
                        className="mt-1 w-full rounded border border-slate-300 bg-white px-2 py-1.5 disabled:bg-slate-100 disabled:text-slate-500"
                      >
                        {AUFGABE_ARTEN.map((a) => (
                          <option key={a} value={a}>{a}</option>
                        ))}
                      </select>
                    </label>
                    <label className="block">
                      <span className="font-medium text-slate-700">Besetzung durch</span>
                      <input
                        value={fBesetzungDurch}
                        onChange={(e) => setFBesetzungDurch(e.target.value)}
                        placeholder="Schulleitung / Schulaufsicht / Wahl durch …"
                        className="mt-1 w-full rounded border border-slate-300 px-2.5 py-1.5"
                      />
                    </label>
                    <label className="block">
                      <span className="font-medium text-slate-700">Herkunft * (Pflichtregel 7.7)</span>
                      <select
                        value={fHerkunft}
                        onChange={(e) => setFHerkunft(e.target.value)}
                        className="mt-1 w-full rounded border border-slate-300 bg-white px-2 py-1.5"
                      >
                        {HERKUNFT_ARTEN.map((h) => (
                          <option key={h} value={h}>{h}</option>
                        ))}
                      </select>
                    </label>
                    <label className="block">
                      <span className="font-medium text-slate-700">
                        Fundstelle {fHerkunft === "Rechtspflicht" ? "*" : "(optional)"}
                      </span>
                      <input
                        value={fFundstelle}
                        onChange={(e) => setFFundstelle(e.target.value)}
                        placeholder="z. B. BASS 18-29 Nr. 5, § 22 SGB VII"
                        className="mt-1 w-full rounded border border-slate-300 px-2.5 py-1.5"
                      />
                    </label>
                    <label className="block">
                      <span className="font-medium text-slate-700">
                        Schulprogrammziel {fHerkunft === "Schulprogramm" ? "*" : "(optional)"}
                      </span>
                      <select
                        value={fZielId}
                        onChange={(e) => setFZielId(e.target.value)}
                        className="mt-1 w-full rounded border border-slate-300 bg-white px-2 py-1.5"
                      >
                        <option value="">(kein Ziel)</option>
                        {ws.schulprogramm.map((z) => (
                          <option key={z.ziel_id} value={z.ziel_id}>{z.bezeichnung}</option>
                        ))}
                      </select>
                    </label>
                    <label className="block">
                      <span className="font-medium text-slate-700">Übergeordnete Aufgabe (NN-Rückfall)</span>
                      <select
                        value={fUebergeordnet}
                        onChange={(e) => setFUebergeordnet(e.target.value)}
                        className="mt-1 w-full rounded border border-slate-300 bg-white px-2 py-1.5"
                      >
                        <option value="">(keine)</option>
                        {ws.alle_aufgaben_optionen
                          .filter((o) => editMode !== "edit" || o.aufgabe_id !== selectedAufgabe?.aufgabe_id)
                          .map((o) => (
                            <option key={o.aufgabe_id} value={o.aufgabe_id}>
                              {o.bezeichnung}
                            </option>
                          ))}
                      </select>
                    </label>
                    <label className="block sm:col-span-2">
                      <span className="font-medium text-slate-700">Sachliche Aufgabenbeschreibung (für GVP)</span>
                      <textarea
                        rows={3}
                        value={fBeschreibung}
                        onChange={(e) => setFBeschreibung(e.target.value)}
                        className="mt-1 w-full rounded border border-slate-300 px-2.5 py-1.5"
                      />
                    </label>
                    <label className="block">
                      <span className="font-medium text-slate-700">Soll-Personen</span>
                      <input type="number" min={0} max={200} value={fSollPers} onChange={(e) => setFSollPers(e.target.value)} className="mt-1 w-full rounded border border-slate-300 px-2.5 py-1.5" />
                    </label>
                    <label className="block">
                      <span className="font-medium text-slate-700">Soll-Vertretung</span>
                      <input type="number" min={0} max={50} value={fSollVert} onChange={(e) => setFSollVert(e.target.value)} className="mt-1 w-full rounded border border-slate-300 px-2.5 py-1.5" />
                    </label>
                    <label className="block">
                      <span className="font-medium text-slate-700">Anrechnung vorgesehen (Std.)</span>
                      <input value={fAnrVorg} onChange={(e) => setFAnrVorg(e.target.value)} className="mt-1 w-full rounded border border-slate-300 px-2.5 py-1.5" />
                    </label>
                    <label className="block">
                      <span className="font-medium text-slate-700">Anrechnungstopf</span>
                      <select
                        value={fAnrAus}
                        onChange={(e) => setFAnrAus(e.target.value)}
                        className="mt-1 w-full rounded border border-slate-300 bg-white px-2 py-1.5"
                      >
                        <option value="">(ohne Topf)</option>
                        {ANRECHNUNG_TOEPFE.map((t) => (
                          <option key={t} value={t}>{t}</option>
                        ))}
                      </select>
                    </label>
                    {ws.qualifikationen_optionen.length > 0 && (
                      <div className="sm:col-span-2">
                        <span className="font-medium text-slate-700">Pflicht-Voraussetzungen (Qualifikationen)</span>
                        <div className="mt-1 flex flex-wrap gap-2">
                          {ws.qualifikationen_optionen.map((q) => {
                            const checked = fVorausIds.includes(q.qualifikation_id);
                            return (
                              <label
                                key={q.qualifikation_id}
                                className="inline-flex items-center gap-1 rounded border border-slate-200 bg-slate-50 px-2 py-1"
                              >
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={() =>
                                    setFVorausIds((prev) =>
                                      checked
                                        ? prev.filter((x) => x !== q.qualifikation_id)
                                        : [...prev, q.qualifikation_id],
                                    )
                                  }
                                />
                                <span>{q.bezeichnung}</span>
                              </label>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>

                  <div className="flex items-center gap-2 pt-2">
                    <button
                      type="submit"
                      disabled={busy}
                      className="rounded bg-slate-900 px-4 py-1.5 font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
                    >
                      {busy ? "Speichert…" : "Aufgabe speichern"}
                    </button>
                  </div>
                </form>
              ) : selectedAufgabe ? (
                <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-4 text-xs">
                  <div className="flex flex-wrap items-start justify-between gap-2 border-b border-slate-100 pb-3">
                    <div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="rounded bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-700">
                          {selectedAufgabe.gvp_bereich ?? "Ohne GVP-Bereich"}
                        </span>
                        <span className="rounded bg-slate-100 px-2 py-0.5 text-[11px] text-slate-600">
                          {selectedAufgabe.fuehrende_quelle === "SVWS" ? "SVWS" : "Werkzeug"}
                        </span>
                        {selectedAufgabe.ist_wahlamt && (
                          <span className="rounded bg-purple-100 px-2 py-0.5 text-[11px] font-semibold text-purple-900">
                            Wahlamt – nur Wahlergebnis dokumentieren
                          </span>
                        )}
                        {!selectedAufgabe.aktiv && (
                          <span className="rounded bg-slate-200 px-2 py-0.5 text-[11px] font-semibold text-slate-700">
                            Inaktiv (archiviert)
                          </span>
                        )}
                      </div>
                      <h2 className="mt-1.5 text-lg font-semibold text-slate-900">{selectedAufgabe.bezeichnung}</h2>
                      <p className="mt-0.5 text-slate-600">
                        {selectedAufgabe.art}
                        {selectedAufgabe.funktionsart ? ` · ${selectedAufgabe.funktionsart}` : ""}
                        {" · "}Herkunft: <strong>{selectedAufgabe.herkunft}</strong>
                        {selectedAufgabe.fundstelle ? ` (${selectedAufgabe.fundstelle})` : ""}
                      </p>
                    </div>
                    {!readOnly && (
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => openEditAufgabe(selectedAufgabe)}
                          className="rounded border border-slate-300 bg-white px-2.5 py-1 font-medium text-slate-700 hover:bg-slate-50"
                        >
                          Bearbeiten
                        </button>
                        {!(selectedAufgabe.fuehrende_quelle === "SVWS" && selectedAufgabe.aktiv) && (
                          <button
                            type="button"
                            onClick={() => handleToggleAktiv(selectedAufgabe)}
                            className="rounded border border-slate-300 bg-white px-2.5 py-1 font-medium text-slate-700 hover:bg-slate-50"
                          >
                            {selectedAufgabe.aktiv ? "Deaktivieren" : "Reaktivieren"}
                          </button>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Zustands-Chips */}
                  <div className="flex flex-wrap gap-1.5">
                    {selectedAufgabe.zustaende.unbesetzt && (
                      <span className="rounded bg-red-100 px-2 py-0.5 font-semibold text-red-900">
                        Unbesetzt (N. N.)
                      </span>
                    )}
                    {selectedAufgabe.zustaende.allein_besetzt && (
                      <span className="rounded bg-blue-100 px-2 py-0.5 font-medium text-blue-900">
                        Allein besetzt
                      </span>
                    )}
                    {selectedAufgabe.zustaende.ohne_vertretung && (
                      <span className="rounded bg-amber-100 px-2 py-0.5 font-semibold text-amber-950">
                        Ohne Vertretung
                      </span>
                    )}
                    {selectedAufgabe.zustaende.ohne_zweite_qualifizierte_person && (
                      <span className="rounded bg-amber-100 px-2 py-0.5 font-semibold text-amber-950">
                        Ohne 2. qualifizierte Person im Haus
                      </span>
                    )}
                    {selectedAufgabe.nn_rueckfall && (
                      <span className="rounded border border-slate-200 bg-slate-50 px-2 py-0.5 text-slate-700">
                        Übergeordnet / Rückfall: <strong>{selectedAufgabe.nn_rueckfall.bezeichnung}</strong> (
                        {selectedAufgabe.nn_rueckfall.traeger_text})
                      </span>
                    )}
                  </div>

                  {selectedAufgabe.aufgabenbeschreibung && (
                    <div className="rounded bg-slate-50 p-3 text-slate-700">
                      <div className="font-semibold text-slate-800 mb-1">Aufgabenbeschreibung (GVP)</div>
                      {selectedAufgabe.aufgabenbeschreibung}
                    </div>
                  )}

                  <div className="grid gap-2 sm:grid-cols-3 rounded border border-slate-200 p-2.5">
                    <div>
                      <div className="text-[11px] text-slate-500">Besetzung durch</div>
                      <div className="font-medium text-slate-900">{selectedAufgabe.besetzung_durch ?? "–"}</div>
                    </div>
                    <div>
                      <div className="text-[11px] text-slate-500">Soll / Ist Köpfe (Vertr.)</div>
                      <div className="font-mono font-semibold text-slate-900">
                        {selectedAufgabe.ist_personen} / {selectedAufgabe.soll_personen ?? "–"} (Vertr.{" "}
                        {selectedAufgabe.ist_vertretung} / {selectedAufgabe.soll_vertretung ?? "–"})
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-slate-500">Anrechnung (vergeben / vorgesehen)</div>
                      <div className="font-mono font-semibold text-slate-900">
                        {formatHours(selectedAufgabe.anrechnung_vergeben_ch)} /{" "}
                        {formatHours(selectedAufgabe.anrechnung_vorgesehen_ch)} Std.
                      </div>
                      {selectedAufgabe.anrechnung_aus && (
                        <div className="text-[10px] text-slate-500">{selectedAufgabe.anrechnung_aus}</div>
                      )}
                    </div>
                  </div>

                  {/* Aktuelle Träger */}
                  <div>
                    <h3 className="font-semibold text-slate-900 mb-2">
                      Aktuelle Träger ({selectedAufgabe.traeger.length})
                    </h3>
                    {selectedAufgabe.traeger.length === 0 ? (
                      <p className="text-slate-500">Derzeit unbesetzt (N. N.).</p>
                    ) : (
                      <ul className="divide-y divide-slate-100 rounded border border-slate-200">
                        {selectedAufgabe.traeger.map((t) => (
                          <li key={t.einsatz_id} className="p-2.5 space-y-1.5">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div>
                                <Link
                                  href={`/kollegium/${encodeURIComponent(t.person_id)}?plan=${encodeURIComponent(ws.plan.plan_id)}`}
                                  className="font-semibold text-blue-800 hover:underline"
                                >
                                  {t.kuerzel} – {t.name}{t.vorname ? `, ${t.vorname}` : ""}
                                </Link>
                                <span className="ml-2 rounded bg-slate-100 px-1.5 py-0.5 text-[11px]">
                                  {t.rolle}{t.detail ? ` (${t.detail})` : ""}
                                </span>
                                {t.anrechnungsstunden_ch > 0 && (
                                  <span className="ml-2 font-mono text-[11px] text-slate-700">
                                    {formatHours(t.anrechnungsstunden_ch)} Std. ({t.anrechnung_aus ?? "ohne Topf"})
                                  </span>
                                )}
                                {!t.wirksam_am_stichtag && (
                                  <span className="ml-2 rounded bg-slate-200 px-1.5 py-0.5 text-[10px] font-medium text-slate-700">
                                    {t.endet_am && t.endet_am < ws.stichtag ? "beendet" : "künftig"}
                                  </span>
                                )}
                              </div>
                              {!readOnly && !(ws.plan.art === "gültig" && selectedAufgabe.fuehrende_quelle === "SVWS") && (
                                <div className="flex items-center gap-1.5">
                                  {t.wirksam_am_stichtag && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setWechselEinsatzId(t.einsatz_id);
                                        setWechselDatum(
                                          ws.stichtag > ws.plan.gilt_ab && ws.stichtag <= ws.plan.gilt_bis
                                            ? ws.stichtag
                                            : (ws.plan.partner_gilt_ab ?? ws.plan.gilt_bis),
                                        );
                                      }}
                                      className="rounded border border-slate-300 px-2 py-0.5 text-[11px] text-slate-700 hover:bg-slate-50"
                                    >
                                      Wechsel ab Datum
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() =>
                                      postAktion(
                                        { aktion: "entferne_einsatz", einsatz_id: t.einsatz_id },
                                        "Zuständigkeit entfernt.",
                                        selectedAufgabe.aufgabe_id,
                                      )
                                    }
                                    className="rounded border border-red-200 px-2 py-0.5 text-[11px] text-red-800 hover:bg-red-50"
                                  >
                                    Entfernen
                                  </button>
                                </div>
                              )}
                            </div>
                            <div className="flex flex-wrap gap-3 text-[11px] text-slate-500">
                              <span>Erfahrung: {t.erfahrung_halbjahre} HJ</span>
                              {t.beginnt_am && <span>ab {t.beginnt_am}</span>}
                              {t.endet_am && <span className="font-medium text-amber-900">endet am {t.endet_am}</span>}
                              {t.abgang_voraussichtlich && (
                                <span className="font-semibold text-red-800">
                                  Abgang {t.abgang_voraussichtlich} ({t.abgang_sicherheit})
                                </span>
                              )}
                              {t.ruecksprache_bis && (
                                <span className="rounded bg-amber-100 px-1.5 py-0.5 text-amber-950">
                                  Rücksprache bis {t.ruecksprache_bis}
                                </span>
                              )}
                            </div>

                            {wechselEinsatzId === t.einsatz_id && (
                              <form
                                onSubmit={handleWechselAbDatum}
                                className="mt-2 flex flex-wrap items-end gap-2 rounded bg-blue-50/70 p-2"
                              >
                                <label className="block">
                                  <span className="text-[11px] font-medium text-slate-700">Nachfolge</span>
                                  <select
                                    required
                                    value={wechselPersonId}
                                    onChange={(e) => setWechselPersonId(e.target.value)}
                                    className="mt-0.5 block rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                                  >
                                    <option value="">Person wählen…</option>
                                    {ws.personen_optionen
                                      .filter((p) => p.person_id !== t.person_id)
                                      .map((p) => (
                                        <option key={p.person_id} value={p.person_id}>
                                          {p.kuerzel} – {p.name}
                                        </option>
                                      ))}
                                  </select>
                                </label>
                                <label className="block">
                                  <span className="text-[11px] font-medium text-slate-700">Wechsel ab Datum</span>
                                  <input
                                    type="date"
                                    required
                                    value={wechselDatum}
                                    onChange={(e) => setWechselDatum(e.target.value)}
                                    className="mt-0.5 block rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                                  />
                                </label>
                                <button
                                  type="submit"
                                  disabled={busy}
                                  className="rounded bg-blue-800 px-2.5 py-1 text-xs font-medium text-white"
                                >
                                  Wechsel eintragen
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setWechselEinsatzId(null)}
                                  className="rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                                >
                                  Abbrechen
                                </button>
                              </form>
                            )}
                          </li>
                        ))}
                      </ul>
                    )}

                    {/* Träger hinzufügen */}
                    {!readOnly && !(ws.plan.art === "gültig" && selectedAufgabe.fuehrende_quelle === "SVWS") && (
                      <form onSubmit={handleAddTraeger} className="mt-2.5 grid gap-2 rounded bg-slate-50 p-2.5 sm:grid-cols-6">
                        <select
                          required
                          value={tPersonId}
                          onChange={(e) => setTPersonId(e.target.value)}
                          aria-label="Person auswählen"
                          className="rounded border border-slate-300 bg-white px-2 py-1 sm:col-span-2"
                        >
                          <option value="">+ Träger / Wahlergebnis wählen…</option>
                          {ws.personen_optionen.map((p) => (
                            <option key={p.person_id} value={p.person_id}>
                              {p.kuerzel} – {p.name}{p.ruecksprache_bis ? " [Rücksprache]" : ""}
                            </option>
                          ))}
                        </select>
                        <select value={tRolle} onChange={(e) => setTRolle(e.target.value)} className="rounded border border-slate-300 bg-white px-2 py-1">
                          <option value="Leitung">Leitung</option>
                          <option value="Stellvertretung">Stellvertretung</option>
                          <option value="Mitarbeit">Mitarbeit</option>
                          <option value="Inhaber">Inhaber</option>
                        </select>
                        <input
                          value={tDetail}
                          onChange={(e) => setTDetail(e.target.value)}
                          placeholder="Detail (z.B. 07a)"
                          className="rounded border border-slate-300 bg-white px-2 py-1"
                        />
                        <input
                          value={tAnr}
                          onChange={(e) => setTAnr(e.target.value)}
                          placeholder="Anr. Std."
                          className="rounded border border-slate-300 bg-white px-2 py-1"
                        />
                        <button
                          type="submit"
                          disabled={busy}
                          className="rounded bg-slate-900 px-2.5 py-1 font-medium text-white hover:bg-slate-800"
                        >
                          Hinzufügen
                        </button>
                        <select value={tTopf} onChange={(e) => setTTopf(e.target.value)} className="rounded border border-slate-300 bg-white px-2 py-1 sm:col-span-3">
                          <option value="">Topf (optional)</option>
                          {ANRECHNUNG_TOEPFE.map((t) => (
                            <option key={t} value={t}>{t}</option>
                          ))}
                        </select>
                        <input
                          type="date"
                          value={tEndetAm}
                          onChange={(e) => setTEndetAm(e.target.value)}
                          title="Endet am (z. B. Wahlende)"
                          className="rounded border border-slate-300 bg-white px-2 py-1 sm:col-span-3"
                        />
                      </form>
                    )}
                  </div>

                  {/* Qualifizierte Reserve im Haus */}
                  <div className="border-t border-slate-100 pt-3">
                    <h3 className="font-semibold text-slate-900">
                      Voraussetzungen & qualifizierte Reserve im Haus
                    </h3>
                    {selectedAufgabe.voraussetzungen.length === 0 ? (
                      <p className="mt-1 text-slate-500">Keine formalen Pflicht-Voraussetzungen hinterlegt.</p>
                    ) : (
                      <div className="mt-1.5 space-y-1.5">
                        <div className="flex flex-wrap gap-1.5">
                          {selectedAufgabe.voraussetzungen.map((v) => (
                            <span key={v.qualifikation_id} className="rounded bg-slate-100 px-2 py-0.5 text-slate-700">
                              {v.bezeichnung}{v.pflicht ? " (Pflicht)" : ""}
                            </span>
                          ))}
                        </div>
                        <div className="text-slate-700">
                          Reserve im Haus ({selectedAufgabe.qualifizierte_reserve.length}):{" "}
                          {selectedAufgabe.qualifizierte_reserve.length === 0 ? (
                            <strong className="text-red-800">Keine weitere qualifizierte Person im Haus</strong>
                          ) : (
                            selectedAufgabe.qualifizierte_reserve.map((r) => (
                              <span key={r.person_id} className="mr-2 inline-block">
                                <strong>{r.kuerzel}</strong> ({r.name})
                                {r.ruecksprache_bis && " [Rücksprache]"}
                              </span>
                            ))
                          )}
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Schutzklasse 2 Wünsche – NUR wenn Selbstauskunft aktiviert! */}
                  {ws.selbstauskunft_aktiv && (
                    <div className="border-t border-slate-100 pt-3">
                      <h3 className="font-semibold text-slate-900">
                        Freigegebene Wünsche (Schutzklasse 2)
                      </h3>
                      {selectedAufgabe.wuensche.length === 0 ? (
                        <p className="mt-1 text-slate-500">Keine freigegebenen Wünsche zu dieser Aufgabe.</p>
                      ) : (
                        <ul className="mt-1 space-y-1">
                          {selectedAufgabe.wuensche.map((w) => (
                            <li key={w.wunsch_id}>
                              <strong>{w.kuerzel}</strong> ({w.name}): {w.richtung}{" "}
                              <span className="text-slate-500">[{w.sichtbar_fuer}]</span>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  )}

                  {/* Besetzungsvorgang (NN-Ausschreibung / Übergabe) */}
                  <div className="border-t border-slate-100 pt-3">
                    <h3 className="font-semibold text-slate-900">Besetzungsvorgang (Ausschreibung / Übergabe)</h3>
                    {selectedAufgabe.besetzungsvorgang ? (
                      <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 rounded border border-amber-200 bg-amber-50/70 p-2.5">
                        <div>
                          <strong className="text-amber-950">
                            {selectedAufgabe.besetzungsvorgang.status === "in_ausschreibung"
                              ? "In Ausschreibung"
                              : "Übergabe läuft"}
                          </strong>
                          <div className="text-slate-700">
                            {[
                              selectedAufgabe.besetzungsvorgang.ausschreibung_am
                                ? `Ausschreibung: ${selectedAufgabe.besetzungsvorgang.ausschreibung_am}`
                                : null,
                              selectedAufgabe.besetzungsvorgang.besetzt_ab
                                ? `Besetzt ab: ${selectedAufgabe.besetzungsvorgang.besetzt_ab}`
                                : null,
                              selectedAufgabe.besetzungsvorgang.uebergabe_bis
                                ? `Übergabe bis: ${selectedAufgabe.besetzungsvorgang.uebergabe_bis}`
                                : null,
                              selectedAufgabe.besetzungsvorgang.notiz,
                            ]
                              .filter(Boolean)
                              .join(" · ")}
                          </div>
                        </div>
                        {!readOnly && (
                          <button
                            type="button"
                            onClick={() =>
                              postAktion(
                                {
                                  aktion: "speichere_besetzungsvorgang",
                                  aufgabe_id: selectedAufgabe.aufgabe_id,
                                  plan_id: ws.plan.plan_id,
                                  status: "entfernen",
                                  ausschreibung_am: null,
                                  besetzt_ab: null,
                                  uebergabe_bis: null,
                                  notiz: null,
                                },
                                "Besetzungsvorgang abgeschlossen/entfernt.",
                                selectedAufgabe.aufgabe_id,
                              )
                            }
                            className="rounded border border-amber-300 bg-white px-2 py-1 text-[11px] font-medium text-amber-950"
                          >
                            Abschließen
                          </button>
                        )}
                      </div>
                    ) : !readOnly ? (
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          postAktion(
                            {
                              aktion: "speichere_besetzungsvorgang",
                              aufgabe_id: selectedAufgabe.aufgabe_id,
                              plan_id: ws.plan.plan_id,
                              status: bvStatus,
                              ausschreibung_am: bvAusschr || null,
                              besetzt_ab: bvBesetztAb || null,
                              uebergabe_bis: bvUebergabeBis || null,
                              notiz: bvNotiz || null,
                            },
                            "Besetzungsvorgang eingetragen.",
                            selectedAufgabe.aufgabe_id,
                          );
                        }}
                        className="mt-1.5 grid gap-2 sm:grid-cols-4"
                      >
                        <select
                          value={bvStatus}
                          onChange={(e) => setBvStatus(e.target.value as "in_ausschreibung" | "uebergabe_laeuft")}
                          className="rounded border border-slate-300 bg-white px-2 py-1"
                        >
                          <option value="in_ausschreibung">In Ausschreibung</option>
                          <option value="uebergabe_laeuft">Übergabe läuft</option>
                        </select>
                        <input type="date" value={bvAusschr} onChange={(e) => setBvAusschr(e.target.value)} title="Ausschreibung am" className="rounded border border-slate-300 px-2 py-1" />
                        <input type="date" value={bvUebergabeBis} onChange={(e) => setBvUebergabeBis(e.target.value)} title="Übergabe bis" className="rounded border border-slate-300 px-2 py-1" />
                        <input value={bvNotiz} onChange={(e) => setBvNotiz(e.target.value)} placeholder="Kurznotiz" className="rounded border border-slate-300 px-2 py-1" />
                        <div className="sm:col-span-4 flex items-center gap-2">
                          <input type="date" value={bvBesetztAb} onChange={(e) => setBvBesetztAb(e.target.value)} title="Besetzt ab" className="rounded border border-slate-300 px-2 py-1" />
                          <button type="submit" disabled={busy} className="rounded border border-slate-300 bg-white px-2.5 py-1 font-medium text-slate-700 hover:bg-slate-50">
                            Vorgang anlegen
                          </button>
                        </div>
                      </form>
                    ) : (
                      <p className="mt-1 text-slate-500">Kein offener Vorgang.</p>
                    )}
                  </div>
                </div>
              ) : (
                <div className="rounded-lg border border-slate-200 bg-white p-6 text-sm text-slate-500">
                  Wählen Sie links eine Aufgabe aus dem GVP-Baum aus oder legen Sie eine neue Aufgabe an.
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: Klassenleitungen (Kompakttabelle) */}
      {tab === "klassenleitungen" && (
        <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-semibold text-slate-900">Klassenleitungen (Kompakttabelle)</h2>
              <p className="text-xs text-slate-600">
                Soll aus Jahrgangsgerüst (Züge Sek I): <strong>{ws.klassenleitungen.soll_klassen_aus_geruest}</strong> ·
                Besetzte Klassenleitungen: <strong>{ws.klassenleitungen.ist_klassen_mit_leitung}</strong>
              </p>
            </div>
          </div>

          {!readOnly && ws.klassenleitungen.aufgabe_id && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!klKlasse || !klPersonId) return;
                postAktion(
                  {
                    aktion: "speichere_einsatz",
                    plan_id: ws.plan.plan_id,
                    aufgabe_id: ws.klassenleitungen.aufgabe_id,
                    person_id: klPersonId,
                    rolle: klRolle,
                    detail: klKlasse,
                    anrechnungsstunden_std: 0,
                    anrechnung_aus: null,
                    beginnt_am: null,
                    endet_am: null,
                  },
                  `Klassenleitung für ${klKlasse} eingetragen.`,
                );
              }}
              className="flex flex-wrap items-center gap-2 rounded bg-slate-50 p-2.5 text-xs"
            >
              <input value={klKlasse} onChange={(e) => setKlKlasse(e.target.value)} placeholder="Klasse (z. B. 07a)" required className="w-32 rounded border border-slate-300 bg-white px-2 py-1" />
              <select value={klPersonId} onChange={(e) => setKlPersonId(e.target.value)} required className="rounded border border-slate-300 bg-white px-2 py-1">
                <option value="">Person wählen…</option>
                {ws.personen_optionen.map((p) => (
                  <option key={p.person_id} value={p.person_id}>{p.kuerzel} – {p.name}</option>
                ))}
              </select>
              <select value={klRolle} onChange={(e) => setKlRolle(e.target.value)} className="rounded border border-slate-300 bg-white px-2 py-1">
                <option value="Leitung">Leitung</option>
                <option value="Stellvertretung">Stellvertretung</option>
              </select>
              <button type="submit" disabled={busy} className="rounded bg-slate-900 px-3 py-1 font-medium text-white">
                Zuweisen
              </button>
            </form>
          )}

          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
              <thead className="bg-slate-50 font-semibold text-slate-600">
                <tr>
                  <th className="px-3 py-2">Klasse</th>
                  <th className="px-3 py-2">Jg.</th>
                  <th className="px-3 py-2">Klassenleitung & Stellvertretung</th>
                  <th className="px-3 py-2">Hinweis</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {ws.klassenleitungen.zeilen.map((z) => (
                  <tr key={z.klasse} className={z.warnung ? "bg-amber-50/40" : ""}>
                    <td className="px-3 py-2 font-mono font-semibold text-slate-900">{z.klasse}</td>
                    <td className="px-3 py-2 font-mono text-slate-600">{z.jahrgang}</td>
                    <td className="px-3 py-2">
                      {z.leitungen.length === 0 ? (
                        <span className="text-red-800 font-medium">N. N.</span>
                      ) : (
                        <div className="flex flex-wrap gap-2">
                          {z.leitungen.map((l) => (
                            <span key={l.einsatz_id} className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2 py-0.5">
                              <strong>{l.kuerzel}</strong> ({l.rolle})
                              {l.unterrichtet_klasse ? (
                                <span className="text-emerald-700" title="Unterrichtet in der Klasse">✓</span>
                              ) : (
                                <span className="text-amber-700" title="Unterrichtet nicht in dieser Klasse">!</span>
                              )}
                            </span>
                          ))}
                        </div>
                      )}
                    </td>
                    <td className="px-3 py-2 text-amber-950">{z.warnung ?? "–"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 3: Anrechnungsbilanz je Topf */}
      {tab === "anrechnungen" && (
        <div className="space-y-4">
          {!readOnly && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                postAktion(
                  {
                    aktion: "aktualisiere_toepfe",
                    plan_id: ws.plan.plan_id,
                    anrechnungskontingent_std: Number.parseFloat(budgetSchule.replace(",", ".")) || 0,
                    leitungszeit_std: Number.parseFloat(budgetLeitung.replace(",", ".")) || 0,
                  },
                  "Anrechnungstöpfe gespeichert.",
                );
              }}
              className="flex flex-wrap items-end gap-3 rounded-lg border border-slate-200 bg-white p-4 text-xs"
            >
              <label className="block">
                <span className="font-medium text-slate-700">Anrechnungskontingent Schule (Std.)</span>
                <input value={budgetSchule} onChange={(e) => setBudgetSchule(e.target.value)} className="mt-1 w-36 rounded border border-slate-300 px-2.5 py-1.5 font-mono" />
              </label>
              <label className="block">
                <span className="font-medium text-slate-700">Leitungszeit-Kontingent (Std.)</span>
                <input value={budgetLeitung} onChange={(e) => setBudgetLeitung(e.target.value)} className="mt-1 w-36 rounded border border-slate-300 px-2.5 py-1.5 font-mono" />
              </label>
              <button type="submit" disabled={busy} className="rounded bg-slate-900 px-3.5 py-1.5 font-semibold text-white">
                Budgets speichern
              </button>
            </form>
          )}

          <div className="grid gap-4 md:grid-cols-3">
            {ws.anrechnungsbilanz.map((tb) => (
              <div
                key={tb.topf}
                className={`rounded-lg border p-4 text-xs ${
                  tb.ueberschritten ? "border-red-300 bg-red-50/40" : "border-slate-200 bg-white"
                }`}
              >
                <div className="font-semibold text-slate-900">{tb.topf}</div>
                <dl className="mt-2 space-y-1">
                  <div className="flex justify-between">
                    <dt className="text-slate-600">Kontingent / Budget:</dt>
                    <dd className="font-mono font-semibold">
                      {tb.budget_ch !== null ? `${formatHours(tb.budget_ch)} Std.` : "ohne Budget (nur Liste)"}
                    </dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-slate-600">Vorgesehen (Bedarf):</dt>
                    <dd className="font-mono">{formatHours(tb.vorgesehen_ch)} Std.</dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-slate-600">Vergeben (Einsatz):</dt>
                    <dd className="font-mono font-semibold">{formatHours(tb.vergeben_ch)} Std.</dd>
                  </div>
                  {tb.rest_gegen_vergeben_ch !== null && (
                    <div className="flex justify-between border-t border-slate-200 pt-1">
                      <dt className="font-medium text-slate-700">Rest (Budget − vergeben):</dt>
                      <dd className={`font-mono font-bold ${tb.rest_gegen_vergeben_ch < 0 ? "text-red-800" : "text-emerald-800"}`}>
                        {formatHours(tb.rest_gegen_vergeben_ch, true)} Std.
                      </dd>
                    </div>
                  )}
                </dl>
                <ul className="mt-3 max-h-60 overflow-y-auto divide-y divide-slate-100 border-t border-slate-100 pt-2">
                  {tb.positionen.map((p) => (
                    <li key={p.aufgabe_id} className="flex justify-between gap-2 py-1">
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedId(p.aufgabe_id);
                          setTab("baum");
                        }}
                        className="text-left text-blue-800 hover:underline truncate"
                      >
                        {p.bezeichnung}
                      </button>
                      <span className="shrink-0 font-mono text-slate-700">
                        {formatHours(p.vergeben_ch)} / {formatHours(p.vorgesehen_ch)}
                      </span>
                    </li>
                  ))}
                  {tb.positionen.length === 0 && <li className="py-1 text-slate-400">Keine Positionen.</li>}
                </ul>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* TAB 4: Schulprogramm-Deckung */}
      {tab === "schulprogramm" && (
        <div className="space-y-4">
          {!readOnly && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                postAktion(
                  {
                    aktion: "speichere_schulprogrammziel",
                    bezeichnung: spBez,
                    beschlossen_am: spBeschl || null,
                    gueltig_bis: spBis || null,
                  },
                  "Schulprogrammziel angelegt.",
                ).then((res) => {
                  if (res) {
                    setSpBez("");
                    setSpBeschl("");
                    setSpBis("");
                  }
                });
              }}
              className="flex flex-wrap items-end gap-2 rounded-lg border border-slate-200 bg-white p-3 text-xs"
            >
              <label className="flex-1 min-w-56">
                <span className="font-medium text-slate-700">Neues Schulprogrammziel</span>
                <input required value={spBez} onChange={(e) => setSpBez(e.target.value)} placeholder="Bezeichnung des Vorhabens…" className="mt-1 w-full rounded border border-slate-300 px-2.5 py-1.5" />
              </label>
              <label>
                <span className="font-medium text-slate-700">Beschlossen am</span>
                <input type="date" value={spBeschl} onChange={(e) => setSpBeschl(e.target.value)} className="mt-1 block rounded border border-slate-300 px-2 py-1.5" />
              </label>
              <label>
                <span className="font-medium text-slate-700">Gültig bis</span>
                <input type="date" value={spBis} onChange={(e) => setSpBis(e.target.value)} className="mt-1 block rounded border border-slate-300 px-2 py-1.5" />
              </label>
              <button type="submit" disabled={busy} className="rounded bg-slate-900 px-3 py-1.5 font-semibold text-white">
                Ziel hinzufügen
              </button>
            </form>
          )}

          <div className="space-y-3">
            {ws.schulprogramm.map((z) => {
              const badge =
                z.status === "ungedeckt_ohne_aufgabe"
                  ? { cls: "bg-red-100 text-red-900", label: "▲ Keine Aufgabe zugeordnet (Absichtserklärung)" }
                  : z.status === "ungedeckt_unbesetzt"
                    ? { cls: "bg-red-100 text-red-900", label: "▲ Aufgaben unbesetzt" }
                    : z.status === "teilweise"
                      ? { cls: "bg-amber-100 text-amber-950", label: "● Teilweise gedeckt" }
                      : { cls: "bg-emerald-100 text-emerald-900", label: "✓ Gedeckt" };

              return (
                <div key={z.ziel_id} className="rounded-lg border border-slate-200 bg-white p-4 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <span className={`rounded px-2 py-0.5 text-[11px] font-semibold ${badge.cls}`}>{badge.label}</span>
                      <h3 className="mt-1 text-sm font-semibold text-slate-900">{z.bezeichnung}</h3>
                      <div className="text-slate-500">
                        {z.beschlossen_am ? `Beschluss: ${z.beschlossen_am}` : "Ohne Beschlussdatum"}
                        {z.gueltig_bis ? ` · gültig bis ${z.gueltig_bis}` : ""}
                      </div>
                    </div>
                    <div className="font-mono text-slate-700">
                      Anrechnung: {formatHours(z.summe_anrechnung_vergeben_ch)} /{" "}
                      {formatHours(z.summe_anrechnung_vorgesehen_ch)} Std.
                    </div>
                  </div>
                  {z.aufgaben.length > 0 && (
                    <ul className="mt-2.5 divide-y divide-slate-100 border-t border-slate-100 pt-2">
                      {z.aufgaben.map((a) => (
                        <li key={a.aufgabe_id} className="flex justify-between py-1">
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedId(a.aufgabe_id);
                              setTab("baum");
                            }}
                            className="text-blue-800 hover:underline font-medium"
                          >
                            {a.bezeichnung}
                          </button>
                          <span className="text-slate-600">
                            {a.traeger_kuerzel.length > 0 ? a.traeger_kuerzel.join(", ") : "N. N."} ({a.ist_personen}/
                            {a.soll_personen ?? "–"})
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* TAB 5: Fristen & Fortbildungsbedarf */}
      {tab === "fristen" && (
        <div className="grid gap-4 lg:grid-cols-2">
          <div className="rounded-lg border border-slate-200 bg-white p-4 text-xs">
            <h2 className="text-sm font-semibold text-slate-900">
              Fristenliste – Wahlämter, Nachweise & Besetzungsvorgänge ({ws.fristen.length})
            </h2>
            {ws.fristen.length === 0 ? (
              <p className="mt-2 text-slate-500">Keine anstehenden Fristen im Betrachtungsfenster.</p>
            ) : (
              <ul className="mt-2 divide-y divide-slate-100">
                {ws.fristen.map((f) => (
                  <li key={f.id} className="flex items-start justify-between gap-2 py-2">
                    <div>
                      <span
                        className={`mr-1.5 rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                          f.dringlichkeit === "hoch"
                            ? "bg-red-100 text-red-900"
                            : f.dringlichkeit === "mittel"
                              ? "bg-amber-100 text-amber-950"
                              : "bg-slate-100 text-slate-700"
                        }`}
                      >
                        {f.kategorie}
                      </span>
                      <strong className="text-slate-900">{f.titel}</strong>
                      <div className="text-slate-600">{f.detail}</div>
                    </div>
                    <span className="shrink-0 font-mono text-slate-500">{f.datum}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="rounded-lg border border-slate-200 bg-white p-4 text-xs">
            <h2 className="text-sm font-semibold text-slate-900">
              Fortbildungsbedarf für Nachfolge & Reserve ({ws.fortbildungsbedarf.length})
            </h2>
            {ws.fortbildungsbedarf.length === 0 ? (
              <p className="mt-2 text-emerald-800">
                Für alle Aufgaben mit Pflicht-Voraussetzungen stehen mindestens zwei qualifizierte Personen bereit.
              </p>
            ) : (
              <ul className="mt-2 divide-y divide-slate-100">
                {ws.fortbildungsbedarf.map((fb) => (
                  <li key={`${fb.aufgabe_id}-${fb.qualifikation_id}`} className="py-2 space-y-0.5">
                    <div className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedId(fb.aufgabe_id);
                          setTab("baum");
                        }}
                        className="font-semibold text-blue-800 hover:underline text-left"
                      >
                        {fb.aufgabe_bezeichnung}
                      </button>
                      <span className="rounded bg-amber-100 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-amber-950">
                        {fb.qualifizierte_personen_gesamt} qual. im Haus
                      </span>
                    </div>
                    <div className="text-slate-700">
                      Erforderliche Qualifikation: <strong>{fb.qualifikation_bezeichnung}</strong>
                    </div>
                    <div className="text-slate-500">{fb.begruendung}</div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}

      {/* TAB 6: Rechtliche Prüfliste (Abschnitt 7.7) */}
      {tab === "pruefliste" && (
        <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-3 text-xs">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Rechtliche Prüfliste für Schulen in NRW (Hauptentwurf Abschnitt 7.7)
            </h2>
            <p className="text-slate-600">
              Prüft den aktuellen Aufgabenkatalog gegen die am Wortlaut belegten NRW-Funktionen (kein Nachweis
              rechtlicher Vollständigkeit). Fehlende Funktionen lassen sich mit einem Klick als Aufgabe anlegen.
            </p>
          </div>
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-left">
              <thead className="bg-slate-50 font-semibold text-slate-600">
                <tr>
                  <th className="px-2.5 py-2">Status</th>
                  <th className="px-2.5 py-2">Funktion & Fundstelle</th>
                  <th className="px-2.5 py-2">Besetzung & Hinweis</th>
                  <th className="px-2.5 py-2">Im Katalog</th>
                  <th className="px-2.5 py-2 text-right">Aktion</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {ws.pruefliste.map((p) => (
                  <tr key={p.eintrag.schluessel}>
                    <td className="px-2.5 py-2">
                      <span
                        className={`rounded px-1.5 py-0.5 text-[11px] font-semibold ${
                          p.status === "besetzt"
                            ? "bg-emerald-100 text-emerald-900"
                            : p.status === "angelegt_unbesetzt"
                              ? "bg-amber-100 text-amber-950"
                              : "bg-red-100 text-red-900"
                        }`}
                      >
                        {p.status === "besetzt"
                          ? "✓ Besetzt"
                          : p.status === "angelegt_unbesetzt"
                            ? "● Unbesetzt"
                            : "○ Fehlt"}
                      </span>
                    </td>
                    <td className="px-2.5 py-2">
                      <div className="font-semibold text-slate-900">{p.eintrag.bezeichnung}</div>
                      <div className="text-slate-500">{p.eintrag.fundstelle}</div>
                    </td>
                    <td className="px-2.5 py-2 text-slate-600">
                      <div>{p.eintrag.besetzung_durch}</div>
                      <div className="text-[11px] text-slate-500">{p.eintrag.qualifikation_entlastung_frist}</div>
                    </td>
                    <td className="px-2.5 py-2">
                      {p.treffer_aufgaben.length === 0 ? (
                        <span className="text-slate-400">–</span>
                      ) : (
                        <ul className="space-y-0.5">
                          {p.treffer_aufgaben.map((t) => (
                            <li key={t.aufgabe_id}>
                              <button
                                type="button"
                                onClick={() => {
                                  setSelectedId(t.aufgabe_id);
                                  setTab("baum");
                                }}
                                className="text-blue-800 hover:underline"
                              >
                                {t.bezeichnung} ({t.ist_personen})
                              </button>
                            </li>
                          ))}
                        </ul>
                      )}
                    </td>
                    <td className="px-2.5 py-2 text-right">
                      {p.status === "fehlt" && !readOnly && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            postAktion(
                              { aktion: "aus_pruefliste", plan_id: ws.plan.plan_id, schluessel: p.eintrag.schluessel },
                              `Aufgabe „${p.eintrag.bezeichnung}“ aus Prüfliste angelegt.`,
                            )
                          }
                          className="rounded border border-slate-300 bg-white px-2 py-1 text-[11px] font-medium text-slate-800 hover:bg-slate-50"
                        >
                          + Anlegen
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 7: Tabellen-Einfügen für bestehenden GVP */}
      {tab === "einfuegen" && (
        <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-3 text-xs">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Bestehenden GVP per Tabellen-Einfügen übernehmen (UI/UX 4.7)
            </h2>
            <p className="text-slate-600">
              Spalten (Tab- oder Semikolon-getrennt aus Excel/Calc):{" "}
              <code>Bezeichnung · Bereich · Kürzel · Rolle · Anrechnung · [Topf] · [Herkunft] · [Fundstelle]</code>
            </p>
          </div>
          <textarea
            rows={7}
            value={pasteText}
            onChange={(e) => {
              setPasteText(e.target.value);
              setPastePreview(null);
            }}
            disabled={readOnly}
            className="w-full rounded border border-slate-300 p-2.5 font-mono text-xs"
          />
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={busy || readOnly}
              onClick={async () => {
                const res = await fetch("/api/aufgaben", {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({ aktion: "tabellen_vorschau", text: pasteText }),
                });
                const json = (await res.json()) as { ok?: boolean; zeilen?: GvpTabellenZeileGeparst[]; error?: string };
                if (res.ok && json.ok && json.zeilen) {
                  setPastePreview(json.zeilen);
                  setErr(null);
                } else {
                  setErr(json.error || "Vorschau fehlgeschlagen.");
                }
              }}
              className="rounded border border-slate-300 bg-white px-3 py-1.5 font-medium text-slate-800 hover:bg-slate-50"
            >
              Vorschau prüfen
            </button>
            <button
              type="button"
              disabled={busy || readOnly || !pastePreview || pastePreview.length === 0 || pastePreview.some((z) => z.fehler)}
              onClick={async () => {
                const res = await postAktion(
                  { aktion: "tabellen_import", plan_id: ws.plan.plan_id, text: pasteText },
                  "GVP-Tabellendaten übernommen.",
                );
                if (res) {
                  const warn = (res.warnungen as string[] | undefined) ?? [];
                  setMsg(
                    `${res.aufgaben_angelegt} Aufgaben und ${res.einsaetze_angelegt} Zuständigkeiten übernommen.${
                      warn.length > 0 ? ` Hinweise: ${warn.join(" | ")}` : ""
                    }`,
                  );
                  setPastePreview(null);
                }
              }}
              className="rounded bg-slate-900 px-3 py-1.5 font-semibold text-white hover:bg-slate-800 disabled:opacity-40"
            >
              Geprüfte Zeilen übernehmen
            </button>
          </div>

          {pastePreview && (
            <div className="overflow-x-auto rounded border border-slate-200">
              <table className="min-w-full divide-y divide-slate-200 text-left">
                <thead className="bg-slate-50 font-semibold text-slate-600">
                  <tr>
                    <th className="px-2 py-1.5">Zeile</th>
                    <th className="px-2 py-1.5">Bezeichnung</th>
                    <th className="px-2 py-1.5">Bereich</th>
                    <th className="px-2 py-1.5">Kürzel / Rolle</th>
                    <th className="px-2 py-1.5">Anr.</th>
                    <th className="px-2 py-1.5">Prüfung</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {pastePreview.map((z) => (
                    <tr key={z.zeilennummer} className={z.fehler ? "bg-red-50" : ""}>
                      <td className="px-2 py-1 font-mono">{z.zeilennummer}</td>
                      <td className="px-2 py-1 font-medium">{z.bezeichnung}</td>
                      <td className="px-2 py-1">{z.bereich}</td>
                      <td className="px-2 py-1">{z.kuerzel || "N. N."} ({z.rolle})</td>
                      <td className="px-2 py-1 font-mono">{z.anrechnung_std}</td>
                      <td className="px-2 py-1">{z.fehler ? <span className="text-red-800 font-semibold">{z.fehler}</span> : "✓ OK"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* TAB 8: GVP prüfen, Fassungen & 3 Ausgaben */}
      {tab === "ausgabe" && (
        <GvpAusgabeUndFassungenPanel
          ws={ws}
          readOnly={readOnly}
          onSelectAufgabe={(id) => {
            setSelectedId(id);
            setTab("baum");
          }}
          onReload={() => reloadWorkspace()}
        />
      )}
    </div>
  );
}

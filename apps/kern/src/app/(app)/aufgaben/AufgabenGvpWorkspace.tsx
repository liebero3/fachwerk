"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { formatHours } from "@fachwerk/schema/client";
import type {
  AufgabenGvpWorkspaceDaten,
  GvpAufgabeKnoten,
  GvpTabellenZeileGeparst,
} from "@fachwerk/fach";
import { Tabelle } from "@/components/ui";
import {
  Auswahl,
  AuswahlFeld,
  FilterChips,
  KleineMeldung,
  Knopf,
  Marke,
  Reiter,
  TextBereich,
  TextFeld,
  dringlichkeitFarbe,
  type Farbe,
  type Option,
} from "@/components/ui-formular";
import { alsZahl, useAktion, useFormular } from "@/lib/formular";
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

const TABS = [
  "baum",
  "klassenleitungen",
  "anrechnungen",
  "schulprogramm",
  "fristen",
  "pruefliste",
  "einfuegen",
  "ausgabe",
] as const;
type TabId = (typeof TABS)[number];

const FILTER = [
  "alle",
  "unbesetzt",
  "allein",
  "ohne_vertretung",
  "ohne_zweite_qual",
  "rechtspflicht",
  "schulprogramm",
  "inaktiv",
] as const;
type FilterId = (typeof FILTER)[number];

const FILTER_PRUEFUNG: Record<FilterId, (k: GvpAufgabeKnoten) => boolean> = {
  alle: () => true,
  unbesetzt: (k) => k.zustaende.unbesetzt,
  allein: (k) => k.zustaende.allein_besetzt,
  ohne_vertretung: (k) => k.zustaende.ohne_vertretung,
  ohne_zweite_qual: (k) => k.zustaende.ohne_zweite_qualifizierte_person,
  rechtspflicht: (k) => k.herkunft === "Rechtspflicht" || k.art === "Beauftragung mit Rechtspflicht",
  schulprogramm: (k) => Boolean(k.ziel_id),
  inaktiv: (k) => !k.aktiv,
};

const TOPF_SCHULE = "Anrechnungsstunden der Schule";

/** Vorbelegung des Aufgabenformulars; die Namen entsprechen den Feldern der API. */
const NEUE_AUFGABE = {
  bezeichnung: "",
  art: "organisatorische Sonderaufgabe",
  funktionsart: "dauerhaft übertragen",
  gvp_bereich: "2 Schulspezifische Schwerpunkte",
  aufgabenbeschreibung: "",
  uebergeordnete_aufgabe_id: "",
  ziel_id: "",
  fundstelle: "",
  besetzung_durch: "Schulleitung",
  herkunft: "Organisation",
  soll_personen: "1",
  soll_vertretung: "0",
  anrechnung_vorgesehen: "0",
  anrechnung_aus: TOPF_SCHULE,
  voraussetzung_ids: [] as string[],
};

const LEERER_VORGANG = { ausschreibung_am: "", besetzt_ab: "", uebergabe_bis: "", notiz: "" };

const PRUEF_STATUS: Record<AufgabenGvpWorkspaceDaten["pruefliste"][number]["status"], [Farbe, string]> = {
  besetzt: ["gruen", "✓ Besetzt"],
  angelegt_unbesetzt: ["gelb", "● Unbesetzt"],
  fehlt: ["rot", "○ Fehlt"],
};

const ZIEL_STATUS: Record<AufgabenGvpWorkspaceDaten["schulprogramm"][number]["status"], [Farbe, string]> = {
  ungedeckt_ohne_aufgabe: ["rot", "▲ Keine Aufgabe zugeordnet (Absichtserklärung)"],
  ungedeckt_unbesetzt: ["rot", "▲ Aufgaben unbesetzt"],
  teilweise: ["gelb", "● Teilweise gedeckt"],
  gedeckt: ["gruen", "✓ Gedeckt"],
};

const ZUSTANDS_CHIPS = [
  ["unbesetzt", "rounded bg-red-100 px-2 py-0.5 font-semibold text-red-900", "Unbesetzt (N. N.)"],
  ["allein_besetzt", "rounded bg-blue-100 px-2 py-0.5 font-medium text-blue-900", "Allein besetzt"],
  ["ohne_vertretung", "rounded bg-amber-100 px-2 py-0.5 font-semibold text-amber-950", "Ohne Vertretung"],
  [
    "ohne_zweite_qualifizierte_person",
    "rounded bg-amber-100 px-2 py-0.5 font-semibold text-amber-950",
    "Ohne 2. qualifizierte Person im Haus",
  ],
] as const;

const EINGABE = "mt-1 w-full rounded border border-slate-300 px-2.5 py-1.5";
const LISTE = "mt-1 w-full rounded border border-slate-300 bg-white px-2 py-1.5";
const GESPERRT = "disabled:bg-slate-100 disabled:text-slate-500";
const KLEIN = "rounded border border-slate-300 bg-white px-2 py-1";
const TAG = "rounded border border-slate-300 px-2 py-1";
const VERWEIS = "text-blue-800 hover:underline";
const KOPF_FETT = "bg-slate-50 font-semibold text-slate-600";

const budgets = (plan: AufgabenGvpWorkspaceDaten["plan"]) => ({
  schule: (plan.anrechnungskontingent_ch / 100).toString(),
  leitung: (plan.leitungszeit_ch / 100).toString(),
});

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
    TABS.includes(initialTab as TabId) ? (initialTab as TabId) : "baum",
  );
  const [filter, setFilter] = useState<FilterId>(
    FILTER.includes(initialFilter as FilterId) ? (initialFilter as FilterId) : "alle",
  );
  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(
    initialAufgabeId ?? initialWorkspace.bereiche[0]?.aufgaben[0]?.aufgabe_id ?? null,
  );
  const { busy, msg, sende } = useAktion();
  const planId = ws.plan.plan_id;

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
  const af = useFormular(NEUE_AUFGABE);
  const bearbeitet = editMode === "edit" ? selectedAufgabe : null;
  const svwsGefuehrt = bearbeitet?.fuehrende_quelle === "SVWS";

  // Träger hinzufügen
  const tf = useFormular({ person_id: "", rolle: "Leitung", detail: "", anrechnung: "0", topf: TOPF_SCHULE, endet_am: "" });
  // Unterjähriger Wechsel ab Datum
  const [wechselEinsatzId, setWechselEinsatzId] = useState<string | null>(null);
  const wf = useFormular({ person_id: "", datum: "" });
  // Besetzungsvorgang
  const bv = useFormular({ status: "in_ausschreibung", ...LEERER_VORGANG });
  // Topf-Budgets
  const topf = useFormular(budgets(ws.plan));
  // Neues Schulprogrammziel
  const zf = useFormular({ bezeichnung: "", beschlossen_am: "", gueltig_bis: "" });
  // Klassenleitung schnell eintragen
  const kl = useFormular({ klasse: "", person_id: "", rolle: "Leitung" });

  // Tabellen-Einfügen
  const [pasteText, setPasteText] = useState(
    "Bezeichnung\tBereich\tKürzel\tRolle\tAnrechnung\tTopf\tHerkunft\tFundstelle\n",
  );
  const [pastePreview, setPastePreview] = useState<GvpTabellenZeileGeparst[] | null>(null);

  async function reloadWorkspace(selectAufgabeId?: string) {
    const res = await fetch(`/api/aufgaben?plan=${encodeURIComponent(planId)}`);
    const json = (await res.json()) as { ok?: boolean; workspace?: AufgabenGvpWorkspaceDaten };
    if (!res.ok || !json.ok || !json.workspace) return;
    setWs(json.workspace);
    topf.setze(budgets(json.workspace.plan));
    if (selectAufgabeId) setSelectedId(selectAufgabeId);
  }

  function postAktion(
    body: Record<string, unknown>,
    erfolg?: string | ((json: Record<string, unknown>) => string),
    nextSelectId?: string,
  ) {
    return sende("/api/aufgaben", body, {
      erfolg,
      danach: (json) =>
        reloadWorkspace(nextSelectId ?? (typeof json.aufgabe_id === "string" ? json.aufgabe_id : undefined)),
    });
  }

  function zeigeAufgabe(aufgabeId: string) {
    setSelectedId(aufgabeId);
    setTab("baum");
  }

  function openNewAufgabe() {
    setEditMode("new");
    af.setze(NEUE_AUFGABE);
  }

  function openEditAufgabe(a: GvpAufgabeKnoten) {
    setEditMode("edit");
    af.setze({
      bezeichnung: a.bezeichnung,
      art: a.art,
      funktionsart: a.funktionsart ?? "",
      gvp_bereich: a.gvp_bereich ?? "",
      aufgabenbeschreibung: a.aufgabenbeschreibung ?? "",
      uebergeordnete_aufgabe_id: a.uebergeordnete_aufgabe_id ?? "",
      ziel_id: a.ziel_id ?? "",
      fundstelle: a.fundstelle ?? "",
      besetzung_durch: a.besetzung_durch ?? "Schulleitung",
      herkunft: a.herkunft || "Organisation",
      soll_personen: a.soll_personen?.toString() ?? "",
      soll_vertretung: a.soll_vertretung?.toString() ?? "",
      anrechnung_vorgesehen: (a.anrechnung_vorgesehen_ch / 100).toString(),
      anrechnung_aus: a.anrechnung_aus ?? TOPF_SCHULE,
      voraussetzung_ids: a.voraussetzungen.map((v) => v.qualifikation_id),
    });
  }

  async function handleSaveAufgabe(e: React.FormEvent) {
    e.preventDefault();
    const { anrechnung_vorgesehen, ...w } = af.werte;
    const res = await postAktion(
      {
        aktion: "speichere_aufgabe",
        aufgabe_id: editMode === "edit" ? selectedAufgabe?.aufgabe_id : null,
        plan_id: planId,
        erwartete_version: bearbeitet?.version,
        ...w,
        funktionsart: w.funktionsart || null,
        gvp_bereich: w.gvp_bereich || null,
        gvp_sortierung: bearbeitet?.gvp_sortierung ?? null,
        aufgabenbeschreibung: w.aufgabenbeschreibung || null,
        uebergeordnete_aufgabe_id: w.uebergeordnete_aufgabe_id || null,
        ziel_id: w.ziel_id || null,
        fundstelle: w.fundstelle || null,
        besetzung_durch: w.besetzung_durch || null,
        aktiv: bearbeitet?.aktiv ?? true,
        soll_personen: w.soll_personen === "" ? null : Number.parseInt(w.soll_personen, 10),
        soll_vertretung: w.soll_vertretung === "" ? null : Number.parseInt(w.soll_vertretung, 10),
        anrechnung_vorgesehen_std: alsZahl(anrechnung_vorgesehen),
        anrechnung_aus: w.anrechnung_aus || null,
      },
      editMode === "edit" ? "Aufgabe gespeichert." : "Neue Aufgabe angelegt.",
    );
    if (res) setEditMode("none");
  }

  function handleToggleAktiv(a: GvpAufgabeKnoten) {
    return postAktion(
      {
        aktion: "setze_aufgabe_aktiv",
        aufgabe_id: a.aufgabe_id,
        plan_id: planId,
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
    if (!selectedAufgabe || !tf.werte.person_id) return;
    const res = await postAktion(
      {
        aktion: "speichere_einsatz",
        plan_id: planId,
        aufgabe_id: selectedAufgabe.aufgabe_id,
        person_id: tf.werte.person_id,
        rolle: tf.werte.rolle,
        detail: tf.werte.detail,
        anrechnungsstunden_std: alsZahl(tf.werte.anrechnung),
        anrechnung_aus: tf.werte.topf || null,
        beginnt_am: null,
        endet_am: tf.werte.endet_am || null,
      },
      "Zuständigkeit eingetragen.",
      selectedAufgabe.aufgabe_id,
    );
    if (res) tf.setze({ person_id: "", detail: "", anrechnung: "0", endet_am: "" });
  }

  async function handleWechselAbDatum(e: React.FormEvent) {
    e.preventDefault();
    const { person_id, datum } = wf.werte;
    if (!wechselEinsatzId || !person_id || !datum) return;
    const res = await postAktion(
      { aktion: "wechsel_ab_datum", einsatz_id: wechselEinsatzId, nachfolge_person_id: person_id, ab_datum: datum },
      (json) => {
        const partnerHinweis =
          json.partner_nachgezogen === true
            ? " Partner-Halbjahr wurde automatisch nachgezogen."
            : ws.plan.partner_plan_id && ws.plan.partner_gilt_ab
              ? " Hinweis: Partner-Halbjahr wurde nicht automatisch verändert (bitte dort prüfen)."
              : "";
        return `Unterjähriger Wechsel zum ${datum} eingetragen.${partnerHinweis}`;
      },
      selectedAufgabe?.aufgabe_id,
    );
    if (res) {
      setWechselEinsatzId(null);
      wf.setze({ person_id: "", datum: "" });
    }
  }

  /** Legt den Besetzungsvorgang der gewählten Aufgabe an oder schließt ihn ab (`status: "entfernen"`). */
  function speichereVorgang(status: string, w: typeof LEERER_VORGANG, erfolg: string) {
    if (!selectedAufgabe) return;
    postAktion(
      {
        aktion: "speichere_besetzungsvorgang",
        aufgabe_id: selectedAufgabe.aufgabe_id,
        plan_id: planId,
        status,
        ausschreibung_am: w.ausschreibung_am || null,
        besetzt_ab: w.besetzt_ab || null,
        uebergabe_bis: w.uebergabe_bis || null,
        notiz: w.notiz || null,
      },
      erfolg,
      selectedAufgabe.aufgabe_id,
    );
  }

  function handleKlassenleitung(e: React.FormEvent) {
    e.preventDefault();
    if (!kl.werte.klasse || !kl.werte.person_id) return;
    postAktion(
      {
        aktion: "speichere_einsatz",
        plan_id: planId,
        aufgabe_id: ws.klassenleitungen.aufgabe_id,
        person_id: kl.werte.person_id,
        rolle: kl.werte.rolle,
        detail: kl.werte.klasse,
        anrechnungsstunden_std: 0,
        anrechnung_aus: null,
        beginnt_am: null,
        endet_am: null,
      },
      `Klassenleitung für ${kl.werte.klasse} eingetragen.`,
    );
  }

  function handleToepfe(e: React.FormEvent) {
    e.preventDefault();
    postAktion(
      {
        aktion: "aktualisiere_toepfe",
        plan_id: planId,
        anrechnungskontingent_std: alsZahl(topf.werte.schule),
        leitungszeit_std: alsZahl(topf.werte.leitung),
      },
      "Anrechnungstöpfe gespeichert.",
    );
  }

  async function handleNeuesZiel(e: React.FormEvent) {
    e.preventDefault();
    const { bezeichnung, beschlossen_am, gueltig_bis } = zf.werte;
    const res = await postAktion(
      {
        aktion: "speichere_schulprogrammziel",
        bezeichnung,
        beschlossen_am: beschlossen_am || null,
        gueltig_bis: gueltig_bis || null,
      },
      "Schulprogrammziel angelegt.",
    );
    if (res) zf.setze({ bezeichnung: "", beschlossen_am: "", gueltig_bis: "" });
  }

  async function handleTabellenImport() {
    const res = await postAktion({ aktion: "tabellen_import", plan_id: planId, text: pasteText }, (json) => {
      const warn = (json.warnungen as string[] | undefined) ?? [];
      const hinweise = warn.length > 0 ? ` Hinweise: ${warn.join(" | ")}` : "";
      return `${json.aufgaben_angelegt} Aufgaben und ${json.einsaetze_angelegt} Zuständigkeiten übernommen.${hinweise}`;
    });
    if (res) setPastePreview(null);
  }

  const traegerAenderbar =
    !readOnly && !(ws.plan.art === "gültig" && selectedAufgabe?.fuehrende_quelle === "SVWS");
  const vorgang = selectedAufgabe?.besetzungsvorgang;
  const personen: Option[] = ws.personen_optionen.map((p) => [p.person_id, `${p.kuerzel} – ${p.name}`]);

  const gefilterteBereiche = useMemo(() => {
    const q = query.trim().toLowerCase();
    const matches = (k: GvpAufgabeKnoten) => {
      if (!FILTER_PRUEFUNG[filter](k)) return false;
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
            <Knopf
              onClick={() => {
                setTab("baum");
                openNewAufgabe();
              }}
              className="rounded border border-slate-300 bg-white px-3 py-1.5 font-medium text-slate-800 hover:bg-slate-50"
            >
              + Neue Aufgabe
            </Knopf>
          )}
          <Knopf art="dunkel" mass="px-3.5 py-1.5 font-semibold" onClick={() => setTab("ausgabe")}>
            GVP prüfen & ausgeben ({ws.vorab_pruefung.length})
          </Knopf>
        </div>
      </div>

      <KleineMeldung msg={msg} />

      {/* Reiterleiste nach UI/UX 4.4 */}
      <Reiter
        mass="px-2.5 py-1.5"
        aktiv={tab}
        onWahl={setTab}
        eintraege={[
          ["baum", `GVP-Baum & Aufgabenblatt (${ws.zaehler.gesamt_aktiv})`],
          [
            "klassenleitungen",
            `Klassenleitungen (${ws.klassenleitungen.ist_klassen_mit_leitung}/${
              ws.klassenleitungen.soll_klassen_aus_geruest || ws.klassenleitungen.zeilen.length
            })`,
          ],
          ["anrechnungen", "Anrechnungsbilanz je Topf"],
          ["schulprogramm", `Schulprogramm-Deckung (${ws.schulprogramm.length})`],
          ["fristen", `Fristen & Fortbildung (${ws.fristen.length})`],
          ["pruefliste", `Rechtliche Prüfliste (${ws.pruefliste.filter((p) => p.status === "fehlt").length} offen)`],
          ["einfuegen", "Tabellen-Einfügen (GVP)"],
          ["ausgabe", `GVP-Ausgabe & Fassungen (${ws.fassungen.length})`],
        ]}
      />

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
            <FilterChips<FilterId>
              mass="px-2 py-1 text-xs font-medium"
              aktiv={filter}
              onWahl={setFilter}
              eintraege={[
                ["alle", `Alle (${ws.zaehler.gesamt_aktiv})`],
                ["unbesetzt", `Unbesetzt (${ws.zaehler.unbesetzt})`],
                ["allein", `Allein besetzt (${ws.zaehler.allein_besetzt})`],
                ["ohne_vertretung", `Ohne Vertretung (${ws.zaehler.ohne_vertretung})`],
                ["ohne_zweite_qual", `Ohne 2. qual. Person (${ws.zaehler.ohne_zweite_qualifizierte_person})`],
                ["rechtspflicht", `Rechtspflicht (${ws.zaehler.rechtspflicht})`],
                ["schulprogramm", `Schulprogramm (${ws.zaehler.schulprogramm})`],
                ...(ws.zaehler.inaktiv > 0 ? ([["inaktiv", `Inaktiv (${ws.zaehler.inaktiv})`]] as const) : []),
              ]}
            />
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
                                  {(
                                    [
                                      ["hoch", "Nach oben", "▲", idx === 0],
                                      ["runter", "Nach unten", "▼", idx === b.aufgaben.length - 1],
                                    ] as const
                                  ).map(([richtung, titel, zeichen, amRand]) => (
                                    <Knopf
                                      key={richtung}
                                      disabled={busy || amRand}
                                      title={titel}
                                      onClick={() =>
                                        postAktion({
                                          aktion: "verschiebe_sortierung",
                                          aufgabe_id: k.aufgabe_id,
                                          plan_id: planId,
                                          richtung,
                                        })
                                      }
                                      className="px-1 text-[10px] text-slate-500 hover:text-slate-900 disabled:opacity-25"
                                    >
                                      {zeichen}
                                    </Knopf>
                                  ))}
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
                    <Knopf
                      onClick={() => setEditMode("none")}
                      className="rounded border border-slate-300 px-2 py-1 text-xs text-slate-600"
                    >
                      Abbrechen
                    </Knopf>
                  </div>

                  <div className="grid gap-3 sm:grid-cols-2">
                    {svwsGefuehrt && (
                      <div className="sm:col-span-2 rounded border border-amber-300 bg-amber-50 px-3 py-2 text-[11px] text-amber-950">
                        Diese Aufgabe wird im SVWS geführt. Bezeichnung, Aufgabenart und Deaktivierung sind
                        planübergreifend gesperrt; GVP-Bereich, Beschreibung, Fundstelle und Bedarf können im Werkzeug gepflegt werden.
                      </div>
                    )}
                    <TextFeld
                      label="Bezeichnung *"
                      rahmen="block sm:col-span-2"
                      required
                      disabled={svwsGefuehrt}
                      {...af.feld("bezeichnung")}
                      className={`${EINGABE} text-sm ${GESPERRT}`}
                    />
                    <AuswahlFeld
                      label="GVP-Bereich (BASS 21-02 Nr. 7)"
                      leer="(ohne Bereich)"
                      optionen={GVP_BEREICHE}
                      {...af.feld("gvp_bereich")}
                      className={LISTE}
                    />
                    <AuswahlFeld
                      label="Funktionsart"
                      leer="(keine)"
                      optionen={FUNKTIONSARTEN}
                      {...af.feld("funktionsart")}
                      className={LISTE}
                    />
                    <AuswahlFeld
                      label="Aufgabenart"
                      optionen={AUFGABE_ARTEN}
                      disabled={svwsGefuehrt}
                      {...af.feld("art")}
                      className={`${LISTE} ${GESPERRT}`}
                    />
                    <TextFeld
                      label="Besetzung durch"
                      {...af.feld("besetzung_durch")}
                      placeholder="Schulleitung / Schulaufsicht / Wahl durch …"
                      className={EINGABE}
                    />
                    <AuswahlFeld
                      label="Herkunft * (Pflichtregel 7.7)"
                      optionen={HERKUNFT_ARTEN}
                      {...af.feld("herkunft")}
                      className={LISTE}
                    />
                    <TextFeld
                      label={<>Fundstelle {af.werte.herkunft === "Rechtspflicht" ? "*" : "(optional)"}</>}
                      {...af.feld("fundstelle")}
                      placeholder="z. B. BASS 18-29 Nr. 5, § 22 SGB VII"
                      className={EINGABE}
                    />
                    <AuswahlFeld
                      label={<>Schulprogrammziel {af.werte.herkunft === "Schulprogramm" ? "*" : "(optional)"}</>}
                      leer="(kein Ziel)"
                      optionen={ws.schulprogramm.map((z) => [z.ziel_id, z.bezeichnung] as const)}
                      {...af.feld("ziel_id")}
                      className={LISTE}
                    />
                    <AuswahlFeld
                      label="Übergeordnete Aufgabe (NN-Rückfall)"
                      leer="(keine)"
                      optionen={ws.alle_aufgaben_optionen
                        .filter((o) => o.aufgabe_id !== bearbeitet?.aufgabe_id)
                        .map((o) => [o.aufgabe_id, o.bezeichnung] as const)}
                      {...af.feld("uebergeordnete_aufgabe_id")}
                      className={LISTE}
                    />
                    <TextBereich
                      label="Sachliche Aufgabenbeschreibung (für GVP)"
                      rahmen="block sm:col-span-2"
                      rows={3}
                      {...af.feld("aufgabenbeschreibung")}
                      className={EINGABE}
                    />
                    <TextFeld
                      label="Soll-Personen"
                      type="number"
                      min={0}
                      max={200}
                      {...af.feld("soll_personen")}
                      className={EINGABE}
                    />
                    <TextFeld
                      label="Soll-Vertretung"
                      type="number"
                      min={0}
                      max={50}
                      {...af.feld("soll_vertretung")}
                      className={EINGABE}
                    />
                    <TextFeld
                      label="Anrechnung vorgesehen (Std.)"
                      {...af.feld("anrechnung_vorgesehen")}
                      className={EINGABE}
                    />
                    <AuswahlFeld
                      label="Anrechnungstopf"
                      leer="(ohne Topf)"
                      optionen={ANRECHNUNG_TOEPFE}
                      {...af.feld("anrechnung_aus")}
                      className={LISTE}
                    />
                    {ws.qualifikationen_optionen.length > 0 && (
                      <div className="sm:col-span-2">
                        <span className="font-medium text-slate-700">Pflicht-Voraussetzungen (Qualifikationen)</span>
                        <div className="mt-1 flex flex-wrap gap-2">
                          {ws.qualifikationen_optionen.map((q) => {
                            const ids = af.werte.voraussetzung_ids;
                            const checked = ids.includes(q.qualifikation_id);
                            return (
                              <label
                                key={q.qualifikation_id}
                                className="inline-flex items-center gap-1 rounded border border-slate-200 bg-slate-50 px-2 py-1"
                              >
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={() =>
                                    af.setze({
                                      voraussetzung_ids: checked
                                        ? ids.filter((x) => x !== q.qualifikation_id)
                                        : [...ids, q.qualifikation_id],
                                    })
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
                    <Knopf
                      art="dunkel"
                      mass="px-4 py-1.5 font-semibold"
                      zusatz="disabled:opacity-50"
                      type="submit"
                      disabled={busy}
                    >
                      {busy ? "Speichert…" : "Aufgabe speichern"}
                    </Knopf>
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
                        <Knopf mass="px-2.5 py-1 font-medium" onClick={() => openEditAufgabe(selectedAufgabe)}>
                          Bearbeiten
                        </Knopf>
                        {!(selectedAufgabe.fuehrende_quelle === "SVWS" && selectedAufgabe.aktiv) && (
                          <Knopf mass="px-2.5 py-1 font-medium" onClick={() => handleToggleAktiv(selectedAufgabe)}>
                            {selectedAufgabe.aktiv ? "Deaktivieren" : "Reaktivieren"}
                          </Knopf>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Zustands-Chips */}
                  <div className="flex flex-wrap gap-1.5">
                    {ZUSTANDS_CHIPS.filter(([z]) => selectedAufgabe.zustaende[z]).map(([, farbe, text]) => (
                      <span key={text} className={farbe}>
                        {text}
                      </span>
                    ))}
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
                                  href={`/kollegium/${encodeURIComponent(t.person_id)}?plan=${encodeURIComponent(planId)}`}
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
                              {traegerAenderbar && (
                                <div className="flex items-center gap-1.5">
                                  {t.wirksam_am_stichtag && (
                                    <Knopf
                                      onClick={() => {
                                        setWechselEinsatzId(t.einsatz_id);
                                        wf.setze({
                                          datum:
                                            ws.stichtag > ws.plan.gilt_ab && ws.stichtag <= ws.plan.gilt_bis
                                              ? ws.stichtag
                                              : (ws.plan.partner_gilt_ab ?? ws.plan.gilt_bis),
                                        });
                                      }}
                                      className="rounded border border-slate-300 px-2 py-0.5 text-[11px] text-slate-700 hover:bg-slate-50"
                                    >
                                      Wechsel ab Datum
                                    </Knopf>
                                  )}
                                  <Knopf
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
                                  </Knopf>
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
                                <AuswahlFeld
                                  label="Nachfolge"
                                  beschriftung="text-[11px] font-medium text-slate-700"
                                  leer="Person wählen…"
                                  optionen={personen.filter((o) => o[0] !== t.person_id)}
                                  required
                                  {...wf.feld("person_id")}
                                  className="mt-0.5 block rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                                />
                                <TextFeld
                                  label="Wechsel ab Datum"
                                  beschriftung="text-[11px] font-medium text-slate-700"
                                  type="date"
                                  required
                                  {...wf.feld("datum")}
                                  className="mt-0.5 block rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                                />
                                <Knopf
                                  type="submit"
                                  disabled={busy}
                                  className="rounded bg-blue-800 px-2.5 py-1 text-xs font-medium text-white"
                                >
                                  Wechsel eintragen
                                </Knopf>
                                <Knopf
                                  onClick={() => setWechselEinsatzId(null)}
                                  className="rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                                >
                                  Abbrechen
                                </Knopf>
                              </form>
                            )}
                          </li>
                        ))}
                      </ul>
                    )}

                    {/* Träger hinzufügen */}
                    {traegerAenderbar && (
                      <form onSubmit={handleAddTraeger} className="mt-2.5 grid gap-2 rounded bg-slate-50 p-2.5 sm:grid-cols-6">
                        <Auswahl
                          leer="+ Träger / Wahlergebnis wählen…"
                          optionen={ws.personen_optionen.map(
                            (p) =>
                              [p.person_id, `${p.kuerzel} – ${p.name}${p.ruecksprache_bis ? " [Rücksprache]" : ""}`] as const,
                          )}
                          required
                          {...tf.feld("person_id")}
                          aria-label="Person auswählen"
                          className="rounded border border-slate-300 bg-white px-2 py-1 sm:col-span-2"
                        />
                        <Auswahl
                          optionen={["Leitung", "Stellvertretung", "Mitarbeit", "Inhaber"]}
                          {...tf.feld("rolle")}
                          className={KLEIN}
                        />
                        <input {...tf.feld("detail")} placeholder="Detail (z.B. 07a)" className={KLEIN} />
                        <input {...tf.feld("anrechnung")} placeholder="Anr. Std." className={KLEIN} />
                        <Knopf art="dunkel" mass="px-2.5 py-1 font-medium" type="submit" disabled={busy}>
                          Hinzufügen
                        </Knopf>
                        <Auswahl
                          leer="Topf (optional)"
                          optionen={ANRECHNUNG_TOEPFE}
                          {...tf.feld("topf")}
                          className="rounded border border-slate-300 bg-white px-2 py-1 sm:col-span-3"
                        />
                        <input
                          type="date"
                          {...tf.feld("endet_am")}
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
                    {vorgang ? (
                      <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 rounded border border-amber-200 bg-amber-50/70 p-2.5">
                        <div>
                          <strong className="text-amber-950">
                            {vorgang.status === "in_ausschreibung" ? "In Ausschreibung" : "Übergabe läuft"}
                          </strong>
                          <div className="text-slate-700">
                            {[
                              vorgang.ausschreibung_am && `Ausschreibung: ${vorgang.ausschreibung_am}`,
                              vorgang.besetzt_ab && `Besetzt ab: ${vorgang.besetzt_ab}`,
                              vorgang.uebergabe_bis && `Übergabe bis: ${vorgang.uebergabe_bis}`,
                              vorgang.notiz,
                            ]
                              .filter(Boolean)
                              .join(" · ")}
                          </div>
                        </div>
                        {!readOnly && (
                          <Knopf
                            onClick={() =>
                              speichereVorgang("entfernen", LEERER_VORGANG, "Besetzungsvorgang abgeschlossen/entfernt.")
                            }
                            className="rounded border border-amber-300 bg-white px-2 py-1 text-[11px] font-medium text-amber-950"
                          >
                            Abschließen
                          </Knopf>
                        )}
                      </div>
                    ) : !readOnly ? (
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          speichereVorgang(bv.werte.status, bv.werte, "Besetzungsvorgang eingetragen.");
                        }}
                        className="mt-1.5 grid gap-2 sm:grid-cols-4"
                      >
                        <Auswahl
                          optionen={[["in_ausschreibung", "In Ausschreibung"], ["uebergabe_laeuft", "Übergabe läuft"]]}
                          {...bv.feld("status")}
                          className={KLEIN}
                        />
                        <input
                          type="date"
                          {...bv.feld("ausschreibung_am")}
                          title="Ausschreibung am"
                          className={TAG}
                        />
                        <input type="date" {...bv.feld("uebergabe_bis")} title="Übergabe bis" className={TAG} />
                        <input {...bv.feld("notiz")} placeholder="Kurznotiz" className={TAG} />
                        <div className="sm:col-span-4 flex items-center gap-2">
                          <input type="date" {...bv.feld("besetzt_ab")} title="Besetzt ab" className={TAG} />
                          <Knopf mass="px-2.5 py-1 font-medium" type="submit" disabled={busy}>Vorgang anlegen</Knopf>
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
              onSubmit={handleKlassenleitung}
              className="flex flex-wrap items-center gap-2 rounded bg-slate-50 p-2.5 text-xs"
            >
              <input
                {...kl.feld("klasse")}
                placeholder="Klasse (z. B. 07a)"
                required
                className="w-32 rounded border border-slate-300 bg-white px-2 py-1"
              />
              <Auswahl
                leer="Person wählen…"
                optionen={personen}
                {...kl.feld("person_id")}
                required
                className={KLEIN}
              />
              <Auswahl optionen={["Leitung", "Stellvertretung"]} {...kl.feld("rolle")} className={KLEIN} />
              <Knopf type="submit" disabled={busy} className="rounded bg-slate-900 px-3 py-1 font-medium text-white">
                Zuweisen
              </Knopf>
            </form>
          )}

          <div className="overflow-x-auto">
            <Tabelle
              kopf={["Klasse", "Jg.", "Klassenleitung & Stellvertretung", "Hinweis"]}
              kopfClassName={KOPF_FETT}
            >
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
            </Tabelle>
          </div>
        </div>
      )}

      {/* TAB 3: Anrechnungsbilanz je Topf */}
      {tab === "anrechnungen" && (
        <div className="space-y-4">
          {!readOnly && (
            <form
              onSubmit={handleToepfe}
              className="flex flex-wrap items-end gap-3 rounded-lg border border-slate-200 bg-white p-4 text-xs"
            >
              <TextFeld
                label="Anrechnungskontingent Schule (Std.)"
                {...topf.feld("schule")}
                className="mt-1 w-36 rounded border border-slate-300 px-2.5 py-1.5 font-mono"
              />
              <TextFeld
                label="Leitungszeit-Kontingent (Std.)"
                {...topf.feld("leitung")}
                className="mt-1 w-36 rounded border border-slate-300 px-2.5 py-1.5 font-mono"
              />
              <Knopf
                type="submit"
                disabled={busy}
                className="rounded bg-slate-900 px-3.5 py-1.5 font-semibold text-white"
              >
                Budgets speichern
              </Knopf>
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
                  {(
                    [
                      [
                        "Kontingent / Budget:",
                        "font-mono font-semibold",
                        tb.budget_ch !== null ? `${formatHours(tb.budget_ch)} Std.` : "ohne Budget (nur Liste)",
                      ],
                      ["Vorgesehen (Bedarf):", "font-mono", `${formatHours(tb.vorgesehen_ch)} Std.`],
                      ["Vergeben (Einsatz):", "font-mono font-semibold", `${formatHours(tb.vergeben_ch)} Std.`],
                    ] as const
                  ).map(([name, klassen, wert]) => (
                    <div key={name} className="flex justify-between">
                      <dt className="text-slate-600">{name}</dt>
                      <dd className={klassen}>{wert}</dd>
                    </div>
                  ))}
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
                      <Knopf
                        onClick={() => zeigeAufgabe(p.aufgabe_id)}
                        className="text-left text-blue-800 hover:underline truncate"
                      >
                        {p.bezeichnung}
                      </Knopf>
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
              onSubmit={handleNeuesZiel}
              className="flex flex-wrap items-end gap-2 rounded-lg border border-slate-200 bg-white p-3 text-xs"
            >
              <TextFeld
                label="Neues Schulprogrammziel"
                rahmen="flex-1 min-w-56"
                required
                {...zf.feld("bezeichnung")}
                placeholder="Bezeichnung des Vorhabens…"
                className={EINGABE}
              />
              <TextFeld
                label="Beschlossen am"
                rahmen=""
                type="date"
                {...zf.feld("beschlossen_am")}
                className="mt-1 block rounded border border-slate-300 px-2 py-1.5"
              />
              <TextFeld
                label="Gültig bis"
                rahmen=""
                type="date"
                {...zf.feld("gueltig_bis")}
                className="mt-1 block rounded border border-slate-300 px-2 py-1.5"
              />
              <Knopf
                type="submit"
                disabled={busy}
                className="rounded bg-slate-900 px-3 py-1.5 font-semibold text-white"
              >
                Ziel hinzufügen
              </Knopf>
            </form>
          )}

          <div className="space-y-3">
            {ws.schulprogramm.map((z) => {
              const [farbe, label] = ZIEL_STATUS[z.status];
              return (
                <div key={z.ziel_id} className="rounded-lg border border-slate-200 bg-white p-4 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <Marke farbe={farbe} mass="rounded px-2 py-0.5 text-[11px]">
                        {label}
                      </Marke>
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
                          <Knopf
                            onClick={() => zeigeAufgabe(a.aufgabe_id)}
                            className="text-blue-800 hover:underline font-medium"
                          >
                            {a.bezeichnung}
                          </Knopf>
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
                      <Marke farbe={dringlichkeitFarbe(f.dringlichkeit)} mass="mr-1.5 rounded px-1.5 py-0.5 text-[10px]">
                        {f.kategorie}
                      </Marke>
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
                      <Knopf
                        onClick={() => zeigeAufgabe(fb.aufgabe_id)}
                        className="font-semibold text-blue-800 hover:underline text-left"
                      >
                        {fb.aufgabe_bezeichnung}
                      </Knopf>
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
            <Tabelle
              kopf={[
                "Status", "Funktion & Fundstelle", "Besetzung & Hinweis", "Im Katalog",
                ["Aktion", "text-right"],
              ]}
              zelle="px-2.5 py-2"
              className="min-w-full divide-y divide-slate-200 text-left"
              kopfClassName={KOPF_FETT}
            >
              {ws.pruefliste.map((p) => (
                <tr key={p.eintrag.schluessel}>
                  <td className="px-2.5 py-2">
                    <Marke farbe={PRUEF_STATUS[p.status][0]}>{PRUEF_STATUS[p.status][1]}</Marke>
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
                            <Knopf onClick={() => zeigeAufgabe(t.aufgabe_id)} className={VERWEIS}>
                              {t.bezeichnung} ({t.ist_personen})
                            </Knopf>
                          </li>
                        ))}
                      </ul>
                    )}
                  </td>
                  <td className="px-2.5 py-2 text-right">
                    {p.status === "fehlt" && !readOnly && (
                      <Knopf
                        disabled={busy}
                        onClick={() =>
                          postAktion(
                            { aktion: "aus_pruefliste", plan_id: planId, schluessel: p.eintrag.schluessel },
                            `Aufgabe „${p.eintrag.bezeichnung}“ aus Prüfliste angelegt.`,
                          )
                        }
                        className="rounded border border-slate-300 bg-white px-2 py-1 text-[11px] font-medium text-slate-800 hover:bg-slate-50"
                      >
                        + Anlegen
                      </Knopf>
                    )}
                  </td>
                </tr>
              ))}
            </Tabelle>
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
            <Knopf
              disabled={busy || readOnly}
              onClick={() =>
                sende<{ zeilen: GvpTabellenZeileGeparst[] }>(
                  "/api/aufgaben",
                  { aktion: "tabellen_vorschau", text: pasteText },
                  { fallback: "Vorschau fehlgeschlagen.", danach: (json) => setPastePreview(json.zeilen) },
                )
              }
              className="rounded border border-slate-300 bg-white px-3 py-1.5 font-medium text-slate-800 hover:bg-slate-50"
            >
              Vorschau prüfen
            </Knopf>
            <Knopf
              art="dunkel"
              mass="px-3 py-1.5 font-semibold"
              zusatz="disabled:opacity-40"
              disabled={busy || readOnly || !pastePreview || pastePreview.length === 0 || pastePreview.some((z) => z.fehler)}
              onClick={handleTabellenImport}
            >
              Geprüfte Zeilen übernehmen
            </Knopf>
          </div>

          {pastePreview && (
            <div className="overflow-x-auto rounded border border-slate-200">
              <Tabelle
                kopf={["Zeile", "Bezeichnung", "Bereich", "Kürzel / Rolle", "Anr.", "Prüfung"]}
                zelle="px-2 py-1.5"
                className="min-w-full divide-y divide-slate-200 text-left"
                kopfClassName={KOPF_FETT}
              >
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
              </Tabelle>
            </div>
          )}
        </div>
      )}

      {/* TAB 8: GVP prüfen, Fassungen & 3 Ausgaben */}
      {tab === "ausgabe" && (
        <GvpAusgabeUndFassungenPanel
          ws={ws}
          readOnly={readOnly}
          onSelectAufgabe={zeigeAufgabe}
          onReload={() => reloadWorkspace()}
        />
      )}
    </div>
  );
}

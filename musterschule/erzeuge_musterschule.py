#!/usr/bin/env python3
"""
Synthetischer Musterschul-Datensatz für Fachwerk (Roadmap B4).

Erzeugt deterministisch (Seed 42) eine vollständig erfundene, aber realitätsnahe
NRW-Gymnasialschule („Muster-Gymnasium Weststadt“, 4->5-zügig in Jg. 5–6,
78 Lehrkräfte + 6 nichtlehrende Beschäftigte + 1 Platzhalter-Planstelle) über
alle 22 fachlichen Tabellen des Datenmodells sowie die Umsetzungstabellen
`variante_aenderung` und `besetzungsvorgang` (Stand nach Dreier-Diskussion vor
Stufe 0) und führt generische Integritäts-, Summen-, Wertebereichs- und
Lückenproben aus.

Verwendung:
    python3 erzeuge_musterschule.py                 # erzeugt musterschule.json
    python3 erzeuge_musterschule.py --sqlite        # zusätzlich musterschule.sqlite (lokal)
"""

from __future__ import annotations

import argparse
import json
import random
import sqlite3
from collections import Counter, defaultdict
from pathlib import Path

SEED = 42
STAND = "2026-10-15"


def meta(quelle: str = "Generator-B4") -> dict:
    return {"erfasst_quelle": quelle, "stand": STAND}


def build_dataset() -> dict:
    rng = random.Random(SEED)

    # ------------------------------------------------------------------
    # 1. Planstände & Prognoseszenarien
    # ------------------------------------------------------------------
    planstand = [
        {
            "plan_id": "2026/27-1",
            "halbjahr": "2026/27-1",
            "gilt_ab": "2026-08-01",
            "gilt_bis": "2027-01-31",
            "art": "gültig",
            "basis_plan_id": None,
            "partner_plan_id": None,
            "bezeichnung": "Aktueller Ist-Stand (nach Statistik 15.10.)",
            "anrechnungskontingent_std": 62.0,
            "leitungszeit_std": 28.0,
            "stellen_soll_std": 1560.0,
            "svws_planungsabschnitt_id": None,
            **meta("SVWS-Extraktor"),
        },
        {
            "plan_id": "2027/28-1",
            "halbjahr": "2027/28-1",
            "gilt_ab": "2027-08-01",
            "gilt_bis": "2028-01-31",
            "art": "Planung",
            "basis_plan_id": None,
            "partner_plan_id": "2027/28-2",
            "bezeichnung": "Unterrichtsverteilung 2027/28 (1. Halbjahr, führendes Jahrespaar)",
            "anrechnungskontingent_std": 64.0,
            "leitungszeit_std": 28.0,
            "stellen_soll_std": 1595.0,
            "svws_planungsabschnitt_id": None,
            **meta("Schulleitung"),
        },
        {
            "plan_id": "2027/28-2",
            "halbjahr": "2027/28-2",
            "gilt_ab": "2028-02-01",
            "gilt_bis": "2028-07-31",
            "art": "Planung",
            "basis_plan_id": None,
            "partner_plan_id": "2027/28-1",
            "bezeichnung": "Unterrichtsverteilung 2027/28 (2. Halbjahr, Partner im Jahrespaar)",
            "anrechnungskontingent_std": 64.0,
            "leitungszeit_std": 28.0,
            "stellen_soll_std": 1595.0,
            "svws_planungsabschnitt_id": None,
            **meta("Schulleitung"),
        },
        {
            "plan_id": "2027/28-1-V1",
            "halbjahr": "2027/28-1",
            "gilt_ab": "2027-08-01",
            "gilt_bis": "2028-01-31",
            "art": "Variante",
            "basis_plan_id": "2027/28-1",
            "partner_plan_id": None,
            "bezeichnung": "Variante V1: Entlastung HOF im Mathe-LK Q1 (Konfliktlösung)",
            "anrechnungskontingent_std": 64.0,
            "leitungszeit_std": 28.0,
            "stellen_soll_std": 1595.0,
            "svws_planungsabschnitt_id": None,
            **meta("Schulleitung"),
        },
    ]

    prognoseszenario = [
        {
            "szenario_id": "sz_5z",
            "bezeichnung": "Dauerhaft fünfzügig",
            "beschreibung": "Ab 2025/26 dauerhaft fünf Eingangsklassen je 27 Schülerinnen und Schüler.",
            "ist_standard": True,
            "kurs_max_gk": 28,
            "kurs_max_lk": 24,
            **meta("Schulleitung"),
        },
        {
            "szenario_id": "sz_4z_2027",
            "bezeichnung": "Rückkehr zu vierzügig ab 2027/28",
            "beschreibung": "Nur die Jahrgänge 2025/26 und 2026/27 sind fünfzügig, ab 2027/28 wieder vier Züge.",
            "ist_standard": False,
            "kurs_max_gk": 28,
            "kurs_max_lk": 24,
            **meta("Schulleitung"),
        },
    ]

    eingangsprognose = []
    for yr in ["2027/28", "2028/29", "2029/30", "2030/31", "2031/32", "2032/33", "2033/34"]:
        eingangsprognose.append({
            "szenario_id": "sz_5z",
            "schuljahr": yr,
            "zuege": 5,
            "schuelerzahl": 135,
            "grundlage": "Schulentwicklungsplanung",
            **meta("Schulleitung"),
        })
        eingangsprognose.append({
            "szenario_id": "sz_4z_2027",
            "schuljahr": yr,
            "zuege": 4,
            "schuelerzahl": 108,
            "grundlage": "Annahme",
            **meta("Schulleitung"),
        })

    uebergangsannahme = []
    for sz in ["sz_5z", "sz_4z_2027"]:
        for jg in ["6", "7", "8", "9", "10", "Q1", "Q2"]:
            uebergangsannahme.append({
                "szenario_id": sz,
                "ziel_jahrgang": jg,
                "verbleib_faktor": 0.98 if jg in ("Q1", "Q2") else 1.0,
                "zuzug_extern": 0,
                "grundlage": "Mittelwert",
                **meta("Schulleitung"),
            })
        # Typischer NRW-Seiteneinstieg von Realschulen in die EF (additiv!)
        uebergangsannahme.append({
            "szenario_id": sz,
            "ziel_jahrgang": "EF",
            "verbleib_faktor": 0.95,
            "zuzug_extern": 22,
            "grundlage": "Mittelwert",
            **meta("Schulleitung"),
        })

    # ------------------------------------------------------------------
    # 2. Fächerkatalog (20 typische NRW-Gymnasialfächer)
    # ------------------------------------------------------------------
    faecher_spec = [
        ("D", "Deutsch", "AF I", True, True),
        ("E", "Englisch", "AF I", True, True),
        ("F", "Französisch", "AF I", True, True),
        ("L", "Latein", "AF I", True, True),
        ("S", "Spanisch", "AF I", True, True),
        ("KU", "Kunst", "AF I", True, True),
        ("MU", "Musik", "AF I", True, True),
        ("GE", "Geschichte", "AF II", True, True),
        ("EK", "Erdkunde", "AF II", True, True),
        ("SW", "Sozialwissenschaften / Politik", "AF II", True, True),
        ("PL", "Philosophie", "AF II", True, True),
        ("PA", "Pädagogik", "AF II", False, True),
        ("ER", "Evangelische Religionslehre", "AF II", True, True),
        ("KR", "Katholische Religionslehre", "AF II", True, True),
        ("M", "Mathematik", "AF III", True, True),
        ("BI", "Biologie", "AF III", True, True),
        ("CH", "Chemie", "AF III", True, True),
        ("PH", "Physik", "AF III", True, True),
        ("IF", "Informatik", "AF III", True, True),
        ("SP", "Sport", "Ohne AF", True, True),
    ]
    fach = [
        {
            "fach_id": f"F_{krz}",
            "kuerzel": krz,
            "bezeichnung": bez,
            "faechergruppe": fg,
            "aktiv": True,
            **meta("SVWS-SQLite"),
        }
        for krz, bez, fg, _, _ in faecher_spec
    ]

    # ------------------------------------------------------------------
    # 3. Jahrgangsgerüst (2026/27-1: Jg 5-6 fünfzügig, Jg 7-10 vierzügig -> ~1.100 SuS, passend zu 78 LK!)
    # ------------------------------------------------------------------
    jg_2627 = [
        ("5", 135, 5, "Ist"),
        ("6", 134, 5, "Ist"),
        ("7", 108, 4, "Ist"),
        ("8", 107, 4, "Ist"),
        ("9", 109, 4, "Ist"),
        ("10", 106, 4, "Ist"),
        ("EF", 128, None, "Ist"),
        ("Q1", 124, None, "Ist"),
        ("Q2", 121, None, "Ist"),
    ]
    jg_2728 = [
        ("5", 135, 5, "Anmeldung"),
        ("6", 135, 5, "Fortschreibung"),
        ("7", 134, 5, "Fortschreibung"),
        ("8", 108, 4, "Fortschreibung"),
        ("9", 107, 4, "Fortschreibung"),
        ("10", 109, 4, "Fortschreibung"),
        ("EF", 123, None, "Prognose"),
        ("Q1", 125, None, "Fortschreibung"),
        ("Q2", 122, None, "Fortschreibung"),
    ]
    jahrgangsgeruest = []
    for jg, sus, zuege, gr in jg_2627:
        jahrgangsgeruest.append({
            "plan_id": "2026/27-1", "jahrgang": jg, "schuelerzahl": sus,
            "zuege": zuege, "grundlage": gr, "zeilenart": "importiert", **meta("SVWS-SQLite"),
        })
    for pid in ("2027/28-1", "2027/28-2"):
        for jg, sus, zuege, gr in jg_2728:
            jahrgangsgeruest.append({
                "plan_id": pid, "jahrgang": jg, "schuelerzahl": sus,
                "zuege": zuege, "grundlage": gr, "zeilenart": "geplant", **meta("Schulleitung"),
            })

    # ------------------------------------------------------------------
    # 4. Schulprogrammziele & Qualifikationskatalog
    # ------------------------------------------------------------------
    schulprogrammziel = [
        {
            "ziel_id": "Z_MINT",
            "bezeichnung": "Forschendes Lernen und MINT-Förderung",
            "beschlossen_am": "2024-06-18",
            "gueltig_bis": "2029-07-31",
            **meta("Schulkonferenz"),
        },
        {
            "ziel_id": "Z_DIGI",
            "bezeichnung": "Selbstständiges Lernen mit digitalen Werkzeugen",
            "beschlossen_am": "2025-05-12",
            "gueltig_bis": "2030-07-31",
            **meta("Schulkonferenz"),
        },
        {
            "ziel_id": "Z_DEMOK",
            "bezeichnung": "Demokratiebildung und schulische Beteiligung",
            "beschlossen_am": "2025-11-20",
            "gueltig_bis": "2029-07-31",
            **meta("Schulkonferenz"),
        },
        {
            "ziel_id": "Z_FOERD",
            "bezeichnung": "Durchgängige Sprach- und Lernförderung in Sek I",
            "beschlossen_am": "2026-03-10",
            "gueltig_bis": "2030-07-31",
            **meta("Schulkonferenz"),
        },
        {
            "ziel_id": "Z_NACHH",
            "bezeichnung": "Bildung für nachhaltige Entwicklung (noch ohne Aufgabe – Lückentest)",
            "beschlossen_am": "2026-06-22",
            "gueltig_bis": "2030-07-31",
            **meta("Schulkonferenz"),
        },
    ]

    qualifikation = []
    for krz, bez, _, has_s1, has_s2 in faecher_spec:
        if has_s1:
            qualifikation.append({
                "qualifikation_id": f"Q_LB_{krz}_S1",
                "bezeichnung": f"Lehrbefähigung {bez} Sek I",
                "art": "Lehrbefähigung",
                "fach_id": f"F_{krz}",
                "stufe": "Sek I",
                **meta("Katalog"),
            })
        if has_s2:
            qualifikation.append({
                "qualifikation_id": f"Q_LB_{krz}_S2",
                "bezeichnung": f"Lehrbefähigung {bez} Sek II",
                "art": "Lehrbefähigung",
                "fach_id": f"F_{krz}",
                "stufe": "Sek II",
                **meta("Katalog"),
            })
    # Unterrichtserlaubnis / Zertifikatskurs Beispiel (Informatik Sek I)
    qualifikation.append({
        "qualifikation_id": "Q_UE_IF_S1",
        "bezeichnung": "Unterrichtserlaubnis Informatik Sek I (Zertifikatskurs)",
        "art": "Unterrichtserlaubnis",
        "fach_id": "F_IF",
        "stufe": "Sek I",
        **meta("Katalog"),
    })
    # Pflichtnachweise & Zertifikate
    extra_quals = [
        ("Q_GEFAHR", "Fachkunde Gefahrstoffe (RISU-NRW)", "Pflichtnachweis", None, None),
        ("Q_STRAHL", "Fachkunde Strahlenschutz (5-Jahres-Frist)", "Pflichtnachweis", "F_PH", None),
        ("Q_ERSTE", "Ersthelfer-Nachweis (2-Jahres-Frist)", "Pflichtnachweis", None, None),
        ("Q_RETTUNG", "Rettungsfähigkeit Schwimmunterricht (4-Jahres-Frist)", "Pflichtnachweis", "F_SP", None),
        ("Q_SICHER", "Ausbildung Sicherheitsbeauftragte (Unfallkasse)", "Pflichtnachweis", None, None),
        ("Q_DIGI_Q", "Qualifizierung Digitalisierungsbeauftragte", "Pflichtnachweis", None, None),
        ("Q_BERAT", "Fortbildung Beratungskompetenz", "Zertifikat", None, None),
        ("Q_BRAND", "Schulung Brandschutzhelfer", "Pflichtnachweis", None, None),
        ("Q_THEATER", "Erfahrung Schultheater / Regie", "besondere Kenntnis", None, None),
    ]
    for qid, bez, art, fid, st in extra_quals:
        qualifikation.append({
            "qualifikation_id": qid, "bezeichnung": bez, "art": art,
            "fach_id": fid, "stufe": st, **meta("Katalog"),
        })

    # ------------------------------------------------------------------
    # 5. Personen (78 Lehrkräfte + 6 nichtlehrende Beschäftigte = 84)
    # ------------------------------------------------------------------
    # Gezielte Fächerkombinationen für realistische gymnasiale Versorgung
    # (inkl. Chemie-Engpass mit genau 4 Chemielehrkräften, davon 1 Abgang 2028)
    surnames = [
        "Hoffmann", "Demir", "Nowak", "Yilmaz", "Brandt", "Kramer", "Albrecht", "Bauer",
        "Becker", "Berger", "Braun", "Busch", "Dietrich", "Engel", "Fischer", "Frank",
        "Fuchs", "Graf", "Groß", "Hahn", "Hartmann", "Horn", "Huber", "Jäger",
        "Kaiser", "Kaya", "Keller", "Klein", "Koch", "König", "Kraus", "Krüger",
        "Kuhn", "Lang", "Lehmann", "Lindner", "Lorenz", "Ludwig", "Maier", "Martin",
        "Mayer", "Meyer", "Möller", "Müller", "Neumann", "Otto", "Peters", "Pfeiffer",
        "Pohl", "Richter", "Ritter", "Roth", "Sauer", "Schäfer", "Schmidt", "Schmitt",
        "Schmitz", "Schneider", "Scholz", "Schreiber", "Schröder", "Schubert", "Schulte", "Schulz",
        "Schuster", "Schwarz", "Seidel", "Simon", "Stein", "Thomas", "Vogt", "Wagner",
        "Walter", "Weber", "Weiß", "Werner", "Winkler", "Winter",
    ]
    firstnames = [
        "Alex", "Andrea", "Anna", "Bastian", "Birgit", "Carsten", "Christian", "Claudia",
        "Daniel", "Derya", "Elena", "Eva", "Fabian", "Felix", "Florian", "Franziska",
        "Hannah", "Heike", "Henrik", "Ines", "Jan", "Jana", "Jonas", "Julia",
        "Karin", "Katharina", "Katrin", "Kerstin", "Lara", "Laura", "Lea", "Lena",
        "Lukas", "Marc", "Marco", "Maren", "Maria", "Markus", "Martin", "Matthias",
        "Max", "Melanie", "Michael", "Miriam", "Nadine", "Nicole", "Nils", "Nina",
        "Oliver", "Patrick", "Paul", "Paula", "Petra", "Philipp", "Sabine", "Sandra",
        "Sarah", "Sebastian", "Silke", "Simon", "Sina", "Sofia", "Sonja", "Stefan",
        "Stefanie", "Susanne", "Sven", "Tanja", "Thomas", "Tim", "Tobias", "Ulrike",
        "Ute", "Vanessa", "Verena", "Volker", "Wiebke", "Yusuf",
    ]

    # 78 Fächerpaare (Nr. 0..5 sind die Ankerfälle aus Abschnitt 3!)
    subject_pairs = [
        ("CH", "M"),   # 0: HOF (Ankerfall: Ruhestand 31.07.2028 angekündigt, einzige Gefahrstoff-Fachkunde)
        ("CH", "BI"),  # 1: DEM (Ankerfall: Stellv. Sammlung, Lehrerrat)
        ("CH", "E"),   # 2: NOW (Ankerfall: Probezeit, Wunsch Jugend forscht & Chemie Sek II)
        ("PH", "M"),   # 3: YIL (Ankerfall: Teilzeit 18, 4 Std. Chemie fachfremd)
        ("PH", "SP"),  # 4: BRA (Ankerfall: Stammschule hier, 10 Std. abgeordnet bis 31.07.2027)
        ("BI", "SP"),  # 5: KRA (Ankerfall: LAA Vorbereitungsdienst 9 Std. bis 31.10.2027)
        ("CH", "BI"),  # 6: vierte Chemielehrkraft (Teilzeit, Elternzeit-Rückkehr im 2. HJ)
        ("D", "GE"), ("D", "E"), ("D", "SW"), ("D", "PL"), ("D", "ER"),
        ("D", "KR"), ("D", "F"), ("D", "L"), ("D", "PA"), ("D", "EK"),
        ("D", "KU"), ("D", "MU"), ("D", "SP"), ("D", "GE"), ("D", "E"),
        ("E", "GE"), ("E", "SW"), ("E", "F"), ("E", "S"), ("E", "EK"),
        ("E", "SP"), ("E", "PA"), ("E", "PL"), ("E", "MU"), ("E", "L"),
        ("F", "GE"), ("F", "S"), ("F", "EK"), ("F", "PL"),
        ("L", "GE"), ("L", "ER"), ("L", "PL"),
        ("S", "SW"), ("S", "EK"), ("S", "GE"),
        ("KU", "D"), ("KU", "E"), ("KU", "GE"), ("KU", "PA"),
        ("MU", "D"), ("MU", "E"), ("MU", "ER"),
        ("M", "PH"), ("M", "IF"), ("M", "IF"), ("M", "BI"), ("M", "SP"),
        ("M", "EK"), ("M", "SW"), ("M", "PL"), ("M", "PH"), ("M", "IF"),
        ("M", "E"), ("M", "D"), ("M", "KR"), ("M", "SP"), ("M", "PH"),
        ("BI", "SP"), ("BI", "EK"), ("BI", "ER"), ("BI", "PA"), ("BI", "D"),
        ("PH", "IF"), ("PH", "SP"), ("PH", "M"),
        ("GE", "SW"), ("GE", "KR"), ("EK", "SP"), ("SW", "ER"), ("PL", "PA"),
        ("SP", "D"),
    ]
    assert len(subject_pairs) == 78

    used_krz = set()
    def make_krz(name: str, idx: int) -> str:
        base = name.upper().replace("Ä", "AE").replace("Ö", "OE").replace("Ü", "UE").replace("ß", "SS")
        cand = base[:3]
        if cand not in used_krz:
            used_krz.add(cand)
            return cand
        cand2 = (base[:2] + base[3:4]).ljust(3, "X")
        if cand2 not in used_krz:
            used_krz.add(cand2)
            return cand2
        cand3 = f"{base[:2]}{idx % 10}"
        while cand3 in used_krz:
            idx += 1
            cand3 = f"{base[:2]}{idx % 10}"
        used_krz.add(cand3)
        return cand3

    person = []
    kapazitaet = []
    person_qualifikation = []

    # Ämterverteilung: 1 SL (A16), 1 STV (A15+), 7 A15-Koordinationen, 16 A14, Rest A13 / Tarif / LAA
    a15_indices = {7, 8, 9, 10, 11, 12, 13, 14, 15}  # 7=SL, 8=STV, 9..15=A15-Koordinationen
    a14_indices = set(range(16, 32))

    teacher_meta = {}
    for i in range(78):
        pid = f"P_{i+1:03d}"
        name = surnames[i]
        vorname = firstnames[i]
        krz = make_krz(name, i)
        f1, f2 = subject_pairs[i]

        # Realistische Alters-/Status- und Abgangsverteilung
        if i == 0:  # HOF
            geb = "1962-03-14"
            status, amt = "Lebenszeit", "OStR"
            abgang, abgang_art, abgang_sich = "2028-07-31", "Ruhestand", "angekündigt"
            befristet_bis = None
            umfang, erm, abw, andere = 25.5, 3.0, 0.0, 0.0
            einsatzstatus = "nur hier tätig"
        elif i == 1:  # DEM
            geb = "1982-09-11"
            status, amt = "Lebenszeit", "StR"
            abgang, abgang_art, abgang_sich = "2049-07-31", "Ruhestand", "rechnerisch"
            befristet_bis = None
            umfang, erm, abw, andere = 25.5, 0.0, 0.0, 0.0
            einsatzstatus = "nur hier tätig"
        elif i == 2:  # NOW
            geb = "1994-05-20"
            status, amt = "Probezeit", "StR"
            abgang, abgang_art, abgang_sich = "2061-07-31", "Ruhestand", "rechnerisch"
            befristet_bis = None
            umfang, erm, abw, andere = 25.5, 0.0, 0.0, 0.0
            einsatzstatus = "nur hier tätig"
        elif i == 3:  # YIL
            geb = "1985-11-04"
            status, amt = "Lebenszeit", "StR"
            abgang, abgang_art, abgang_sich = "2052-07-31", "Ruhestand", "rechnerisch"
            befristet_bis = None
            umfang, erm, abw, andere = 18.0, 0.0, 0.0, 0.0
            einsatzstatus = "nur hier tätig"
        elif i == 4:  # BRA (Abordnung weg bis 31.07.2027)
            geb = "1981-02-19"
            status, amt = "Lebenszeit", "StR"
            abgang, abgang_art, abgang_sich = "2048-07-31", "Ruhestand", "rechnerisch"
            befristet_bis = None
            umfang, erm, abw, andere = 25.5, 0.0, 0.0, 10.0
            einsatzstatus = "Stammschule hier und auch anderswo tätig"
        elif i == 5:  # KRA (LAA bis 31.10.2027)
            geb = "1998-06-08"
            status, amt = "Vorbereitungsdienst", "StRef"
            abgang, abgang_art, abgang_sich = "2027-10-31", "Ende der Ausbildung", "feststehend"
            befristet_bis = "2027-10-31"
            umfang, erm, abw, andere = 9.0, 0.0, 0.0, 0.0
            einsatzstatus = "nur hier tätig"
        elif i == 6:  # Elternzeit-Rückkehr im 2. HJ 2026/27 (Teilzeit 14 Std.)
            geb = "1989-07-22"
            status, amt = "Lebenszeit", "StR"
            abgang, abgang_art, abgang_sich = "2056-07-31", "Ruhestand", "rechnerisch"
            befristet_bis = None
            umfang, erm, abw, andere = 14.0, 0.0, 14.0, 0.0  # im 1. HJ abwesend, ab 2027/28 wieder 14 Std. da!
            einsatzstatus = "nur hier tätig"
        else:
            # Alterskohorten realistisch streuen (ca. 7 Abgänge in den nächsten 5 Jahren)
            if i in (10, 22, 35):  # angekündigte Ruhestände 2027–2029
                birth_year = 1961 + (i % 3)
                abgang = f"{birth_year + 66}-07-31"
                abgang_art, abgang_sich = "Ruhestand", "angekündigt"
                status = "Lebenszeit"
                befristet_bis = None
            elif i in (44, 58, 69, 75):  # rechnerische Ruhestände 2028–2031
                birth_year = 1962 + (i % 4)
                abgang = f"{birth_year + 66}-07-31"
                abgang_art, abgang_sich = "Ruhestand", "rechnerisch"
                status = "Lebenszeit"
                befristet_bis = None
            elif i in (76, 77):  # 2 weitere LAA / Vertretungskräfte befristet
                birth_year = 1996 + (i - 76)
                status = "Tarif befristet" if i == 76 else "Vorbereitungsdienst"
                abgang = "2027-07-31" if i == 76 else "2027-10-31"
                abgang_art = "Befristungsende" if i == 76 else "Ende der Ausbildung"
                abgang_sich = "feststehend"
                befristet_bis = abgang
            else:
                birth_year = rng.randint(1968, 1995)
                abgang = f"{birth_year + 67}-07-31"
                abgang_art, abgang_sich = "Ruhestand", "rechnerisch"
                if i in (71, 72, 73):
                    status = "Probezeit"
                elif i in (74,):
                    status = "Tarif unbefristet"
                else:
                    status = "Lebenszeit"
                befristet_bis = None

            geb = f"{birth_year}-{rng.randint(1,12):02d}-{rng.randint(1,28):02d}"
            if i == 7:
                amt = "OStD"
            elif i in (8, 9, 10, 11, 12, 13, 14, 15):
                amt = "StD"
            elif i in a14_indices:
                amt = "OStR"
            elif status == "Vorbereitungsdienst":
                amt = "StRef"
            elif status.startswith("Tarif"):
                amt = "TB"
            else:
                amt = "StR"

            # Teilzeitquote ~50 % (realistisch für NRW-Gymnasien, aber nicht SL/A15)
            if status == "Vorbereitungsdienst":
                umfang = 9.0
            elif i in a15_indices:
                umfang = 25.5
            elif rng.random() < 0.52:
                umfang = rng.choice([12.0, 14.0, 16.0, 18.0, 20.0])
            else:
                umfang = 25.5

            erm = 3.0 if birth_year <= 1966 else (1.5 if birth_year <= 1971 and rng.random() < 0.4 else 0.0)
            abw = 0.0
            andere = 0.0
            einsatzstatus = "nur hier tätig"
            if i == 64:  # Teilabordnung von anderer Schule hierher (8 Std.)
                einsatzstatus = "Stammschule anderswo"
                umfang = 8.0
                abgang = "2027-07-31"
                abgang_art, abgang_sich = "Ende der Abordnung", "feststehend"

        person.append({
            "person_id": pid,
            "kuerzel": krz,
            "name": name,
            "vorname": vorname,
            "geburtsdatum": geb,
            "personalgruppe": "Lehrkraft",
            "dienstherr": "Land",
            "lehramt": "Gymnasium/Gesamtschule",
            "status": status,
            "amt": amt,
            "eintritt_schule": f"{max(2005, int(geb[:4]) + 27)}-08-01",
            "befristet_bis": befristet_bis,
            "abgang_voraussichtlich": abgang,
            "abgang_art": abgang_art,
            "abgang_sicherheit": abgang_sich,
            "ist_platzhalter": False,
            **meta("SVWS-SQLite"),
        })

        # Kapazität 2026/27-1
        kapazitaet.append({
            "person_id": pid,
            "plan_id": "2026/27-1",
            "gilt_ab": "2026-08-01",
            "gilt_bis": "2027-01-31",
            "einheit": "Unterrichtsstunden",
            "umfang_std": umfang,
            "ermaessigung_std": erm,
            "abwesenheit_std": abw,
            "mehrleistung_std": 0.0,
            "einsatzstatus": einsatzstatus,
            "andere_schule_std": andere,
            "zeilenart": "importiert",
            **meta("SVWS-SQLite"),
        })

        # Kapazität 2027/28-1 und 2027/28-2 (inkl. Rückkehr BRA, Rückkehr P_007, Ausscheiden KRA/Befristete)
        for p_id, g_ab, g_bis in [("2027/28-1", "2027-08-01", "2028-01-31"), ("2027/28-2", "2028-02-01", "2028-07-31")]:
            if abgang and abgang < g_ab:
                continue
            u27 = umfang
            abw27 = abw
            and27 = andere
            if i == 4:  # BRA Rückkehr aus Abordnung zum 01.08.2027
                and27 = 0.0
            if i == 5 or i == 77:  # LAA endet am 31.10.2027 -> im 1. HJ noch 0 selbstst. U.
                u27 = 0.0
            if i == 6:  # Rückkehr aus Elternzeit ab 2027/28 mit 14 Std.
                abw27 = 0.0
            kapazitaet.append({
                "person_id": pid,
                "plan_id": p_id,
                "gilt_ab": g_ab,
                "gilt_bis": g_bis,
                "einheit": "Unterrichtsstunden",
                "umfang_std": u27,
                "ermaessigung_std": erm,
                "abwesenheit_std": abw27,
                "mehrleistung_std": 0.0,
                "einsatzstatus": "nur hier tätig" if i == 4 else einsatzstatus,
                "andere_schule_std": and27,
                "zeilenart": "geplant",
                **meta("Schulleitung"),
            })

        # Qualifikationen (Lehrbefähigung Sek I + Sek II für beide Fächer)
        for fk in (f1, f2):
            has_s1 = next(x[3] for x in faecher_spec if x[0] == fk)
            if has_s1:
                person_qualifikation.append({
                    "person_id": pid,
                    "qualifikation_id": f"Q_LB_{fk}_S1",
                    "nachweis": "Zeugnis",
                    "erworben_am": f"{int(geb[:4]) + 26}-06-01",
                    "gueltig_bis": None,
                    **meta("SVWS-SQLite"),
                })
            person_qualifikation.append({
                "person_id": pid,
                "qualifikation_id": f"Q_LB_{fk}_S2",
                "nachweis": "Zeugnis",
                "erworben_am": f"{int(geb[:4]) + 26}-06-01",
                "gueltig_bis": None,
                **meta("SVWS-SQLite"),
            })

        # Zertifikatskurs Informatik Sek I für eine Mathematiklehrkraft
        if i == 50:
            person_qualifikation.append({
                "person_id": pid, "qualifikation_id": "Q_UE_IF_S1",
                "nachweis": "Zertifikat", "erworben_am": "2024-07-01", "gueltig_bis": None,
                **meta("SVWS-SQLite"),
            })

        teacher_meta[pid] = {
            "krz": krz, "f1": f1, "f2": f2, "umfang": umfang, "erm": erm,
            "abw": abw, "andere": andere, "avail26": max(0.0, umfang - erm - abw - andere),
        }

    # 6 nichtlehrende Beschäftigte (ohne Geburtsdatum für Personal anderer Träger!)
    non_teachers = [
        ("P_079", "SOM", "Sommer", "Tanja", "Schulsozialarbeit", "Schulträger", "Tarif befristet", "2027-12-31", 30.0),
        ("P_080", "WOLF", "Wolf", "Miriam", "Schulsozialarbeit", "Schulträger", "Tarif unbefristet", None, 30.0),
        ("P_081", "ZIM", "Zimmermann", "Petra", "Sekretariat", "Schulträger", "Tarif unbefristet", None, 39.0),
        ("P_082", "BEC2", "Beck", "Sabine", "Sekretariat", "Schulträger", "Tarif unbefristet", None, 20.0),
        ("P_083", "KRU2", "Krug", "Volker", "Hausmeister", "Schulträger", "Tarif unbefristet", None, 39.0),
        ("P_084", "LIN2", "Linke", "Jana", "MPT", "Land", "Tarif unbefristet", None, 28.0),
    ]
    for pid, krz, name, vn, pg, dh, st, befr, zeitstd in non_teachers:
        person.append({
            "person_id": pid, "kuerzel": krz, "name": name, "vorname": vn,
            "geburtsdatum": None, "personalgruppe": pg, "dienstherr": dh,
            "lehramt": None, "status": st, "amt": None, "eintritt_schule": "2021-08-01",
            "befristet_bis": befr, "abgang_voraussichtlich": befr,
            "abgang_art": "Befristungsende" if befr else None,
            "abgang_sicherheit": "feststehend" if befr else None,
            "ist_platzhalter": False,
            **meta("Werkzeug"),
        })
        for p_id, g_ab, g_bis in [("2026/27-1", "2026-08-01", "2027-01-31"), ("2027/28-1", "2027-08-01", "2028-01-31"), ("2027/28-2", "2028-02-01", "2028-07-31")]:
            if befr and befr < g_ab:
                continue
            z_art = "importiert" if (p_id == "2026/27-1" and dh == "Land") else "geplant"
            kapazitaet.append({
                "person_id": pid, "plan_id": p_id, "gilt_ab": g_ab, "gilt_bis": g_bis,
                "einheit": "Zeitstunden", "umfang_std": zeitstd,
                "ermaessigung_std": 0.0, "abwesenheit_std": 0.0, "mehrleistung_std": 0.0,
                "einsatzstatus": "nur hier tätig", "andere_schule_std": 0.0,
                "zeilenart": z_art, **meta("SVWS-Extraktor" if z_art == "importiert" else "Werkzeug"),
            })

    # 1 Platzhalter-Planstelle für 2027/28 (noch nicht eingestellte Lehrkraft Chemie/Mathematik)
    person.append({
        "person_id": "P_085", "kuerzel": "NN-CH", "name": "N. N. (Planstelle Chemie/Mathematik)", "vorname": "",
        "geburtsdatum": None, "personalgruppe": "Lehrkraft", "dienstherr": "Land",
        "lehramt": "Gymnasium/Gesamtschule", "status": "Lebenszeit", "amt": None, "eintritt_schule": None,
        "befristet_bis": None, "abgang_voraussichtlich": None, "abgang_art": None, "abgang_sicherheit": None,
        "ist_platzhalter": True, **meta("Schulleitung"),
    })
    for p_id, g_ab, g_bis in [("2027/28-1", "2027-08-01", "2028-01-31"), ("2027/28-2", "2028-02-01", "2028-07-31")]:
        kapazitaet.append({
            "person_id": "P_085", "plan_id": p_id, "gilt_ab": g_ab, "gilt_bis": g_bis,
            "einheit": "Unterrichtsstunden", "umfang_std": 25.5,
            "ermaessigung_std": 0.0, "abwesenheit_std": 0.0, "mehrleistung_std": 0.0,
            "einsatzstatus": "nur hier tätig", "andere_schule_std": 0.0,
            "zeilenart": "geplant", **meta("Schulleitung"),
        })
    for qid in ("Q_LB_CH_S1", "Q_LB_CH_S2", "Q_LB_M_S1", "Q_LB_M_S2"):
        person_qualifikation.append({
            "person_id": "P_085", "qualifikation_id": qid, "nachweis": "Zeugnis",
            "erworben_am": None, "gueltig_bis": None, **meta("Schulleitung"),
        })

    # Pflichtnachweise & Zertifikate an Beispielpersonen (inkl. bald ablaufender Fristen!)
    cert_assignments = [
        ("P_001", "Q_GEFAHR", "Zertifikat", "2019-05-10", None),       # Einzige Gefahrstoff-Fachkunde -> HOF!
        ("P_004", "Q_STRAHL", "Zertifikat", "2022-04-01", "2027-03-31"),  # läuft bald ab (5 J.)!
        ("P_050", "Q_STRAHL", "Zertifikat", "2024-11-15", "2029-11-15"),  # zweite Fachkunde Strahlenschutz
        ("P_002", "Q_ERSTE", "Zertifikat", "2025-03-20", "2027-03-20"),   # läuft bald ab (2 J.)!
        ("P_018", "Q_ERSTE", "Zertifikat", "2025-09-10", "2027-09-10"),
        ("P_025", "Q_ERSTE", "Zertifikat", "2026-02-15", "2028-02-15"),
        ("P_033", "Q_ERSTE", "Zertifikat", "2026-05-12", "2028-05-12"),
        ("P_041", "Q_ERSTE", "Zertifikat", "2026-06-01", "2028-06-01"),
        ("P_005", "Q_RETTUNG", "Zertifikat", "2023-07-01", "2027-07-01"),  # läuft dieses Schuljahr ab!
        ("P_020", "Q_RETTUNG", "Zertifikat", "2025-05-15", "2029-05-15"),
        ("P_055", "Q_RETTUNG", "Zertifikat", "2024-09-20", "2028-09-20"),
        ("P_028", "Q_SICHER", "Zertifikat", "2023-03-01", None),
        ("P_015", "Q_DIGI_Q", "Zertifikat", "2024-02-10", None),
        ("P_021", "Q_BERAT", "Zertifikat", "2022-10-01", None),
        ("P_022", "Q_BERAT", "Zertifikat", "2023-06-15", None),
        ("P_028", "Q_BRAND", "Zertifikat", "2024-04-01", None),
        ("P_031", "Q_BRAND", "Zertifikat", "2024-04-01", None),
        ("P_046", "Q_THEATER", "Selbstauskunft", "2020-01-01", None),  # ungenutzte Qualifikation!
    ]
    for pid, qid, nw, erw, gbis in cert_assignments:
        person_qualifikation.append({
            "person_id": pid, "qualifikation_id": qid, "nachweis": nw,
            "erworben_am": erw, "gueltig_bis": gbis, **meta("Sekretariat" if nw == "Zertifikat" else "Selbstauskunft"),
        })

    # ------------------------------------------------------------------
    # 6. Aufgabenkatalog (39 Unterrichtsaufgaben + 68 GVP-Aufgaben = 107)
    # ------------------------------------------------------------------
    aufgabe = []
    voraussetzung = []
    bedarf = []
    stundentafel = []

    # 6a. Unterrichtsaufgaben je Fach und Stufe
    for krz, bez, _, has_s1, has_s2 in faecher_spec:
        if has_s1:
            aid = f"A_U_{krz}_S1"
            aufgabe.append({
                "aufgabe_id": aid, "bezeichnung": f"Unterricht {bez} Sek I", "art": "Unterricht",
                "funktionsart": None, "gvp_bereich": None, "gvp_sortierung": None, "aufgabenbeschreibung": None,
                "uebergeordnete_aufgabe_id": None, "fach_id": f"F_{krz}", "stufe": "Sek I",
                "ziel_id": None, "fundstelle": "APO-S I / Stundentafel", "besetzung_durch": "Schulleitung",
                "asd_anrechnungsgrund": None, "fuehrende_quelle": "SVWS", "svws_funktion_id": None,
                "aktiv": True, **meta("SVWS-SQLite"),
            })
            voraussetzung.append({"aufgabe_id": aid, "qualifikation_id": f"Q_LB_{krz}_S1", "pflicht": True, **meta("Katalog")})
        if has_s2:
            aid = f"A_U_{krz}_S2"
            aufgabe.append({
                "aufgabe_id": aid, "bezeichnung": f"Unterricht {bez} Sek II", "art": "Unterricht",
                "funktionsart": None, "gvp_bereich": None, "gvp_sortierung": None, "aufgabenbeschreibung": None,
                "uebergeordnete_aufgabe_id": None, "fach_id": f"F_{krz}", "stufe": "Sek II",
                "ziel_id": None, "fundstelle": "APO-GOSt", "besetzung_durch": "Schulleitung",
                "asd_anrechnungsgrund": None, "fuehrende_quelle": "SVWS", "svws_funktion_id": None,
                "aktiv": True, **meta("SVWS-SQLite"),
            })
            voraussetzung.append({"aufgabe_id": aid, "qualifikation_id": f"Q_LB_{krz}_S2", "pflicht": True, **meta("Katalog")})

    # Stundentafel (typische NRW-G9-Stundentafel Sek I inkl. Epochenfächer in Jg 7-10)
    # Format: (fach_krz, jahrgang, wochenstunden, halbjahre [Modellwerte: beide, nur das erste, nur das zweite])
    st_rows = [
        # Deutsch, Englisch, Mathematik durchgehend 5-10
        *[("D", j, 4 if j in ("5", "6", "7", "8") else 3, "beide") for j in ("5", "6", "7", "8", "9", "10")],
        *[("E", j, 4 if j in ("5", "6", "7") else 3, "beide") for j in ("5", "6", "7", "8", "9", "10")],
        *[("M", j, 4 if j in ("5", "6", "7", "8") else 3, "beide") for j in ("5", "6", "7", "8", "9", "10")],
        # Sport durchgehend
        *[("SP", j, 3 if j in ("5", "6", "7") else 2, "beide") for j in ("5", "6", "7", "8", "9", "10")],
        # Naturwissenschaften (mit Chemie 7-10 à 2 Std. wie im Beispiel!)
        ("BI", "5", 2, "beide"), ("BI", "6", 2, "beide"), ("BI", "8", 2, "beide"), ("BI", "10", 2, "beide"),
        ("CH", "7", 2, "beide"), ("CH", "8", 2, "beide"), ("CH", "9", 2, "beide"), ("CH", "10", 2, "beide"),
        ("PH", "6", 2, "nur das zweite"), ("PH", "7", 2, "beide"), ("PH", "8", 2, "nur das erste"), ("PH", "9", 2, "beide"), ("PH", "10", 2, "beide"),
        ("IF", "5", 2, "nur das erste"), ("IF", "6", 2, "nur das zweite"),
        # Gesellschaftswissenschaften (teilweise epochal!)
        ("EK", "5", 2, "beide"), ("EK", "7", 2, "nur das erste"), ("EK", "9", 2, "beide"),
        ("GE", "6", 2, "beide"), ("GE", "8", 2, "beide"), ("GE", "10", 2, "beide"),
        ("SW", "7", 2, "nur das zweite"), ("SW", "9", 2, "beide"), ("SW", "10", 2, "beide"),
        # Kunst & Musik (teilweise epochal!)
        ("KU", "5", 2, "beide"), ("KU", "7", 2, "nur das erste"), ("KU", "9", 2, "beide"),
        ("MU", "5", 2, "beide"), ("MU", "6", 2, "beide"), ("MU", "7", 2, "nur das zweite"), ("MU", "10", 2, "beide"),
    ]
    for krz, jg, ws, hj in st_rows:
        stundentafel.append({
            "aufgabe_id": f"A_U_{krz}_S1",
            "jahrgang": jg,
            "gueltig_ab": "2024-08-01",
            "wochenstunden": ws,
            "halbjahre": hj,
            **meta("Schulleitung"),
        })

    # 6b. Aufgaben außerhalb des Unterrichts (frei erfunden, gegliedert nach BASS 21-02 Nr. 7 + eigene Werkzeuggruppe Gremien)
    # Format: (id, bez, art, funktionsart, gvp_bereich, beschr, parent, fach_id, ziel_id, fundstelle, besetzung, soll_p, soll_v, anr, anr_aus, bes_status, qual_req, asd_anr, svws_fid, fuehr_q, assign_list)
    gvp_specs = [
        # 1.1 Schulleitung (BASS 21-02 Nr. 7 Nr. 1.1)
        ("A_GVP_LEITUNG", "Schulleitung (Gesamtleitung)", "Funktion", "Schulleitungsmitglied", "1.1 Schulleitung",
         "Gesamtleitung, Personalplanung, Schulprogramm, Rechts- und Krisenverantwortung.", None, None, None,
         "§ 59 SchulG", "Schulaufsicht", 1, 1, 14.0, "Leitungszeit", "besetzt", None, "900", 1, "SVWS", [("P_008", "Leitung", 14.0)]),
        ("A_GVP_STELLV", "Ständige Vertretung und zentrale Verwaltung", "Funktion", "Schulleitungsmitglied", "1.1 Schulleitung",
         "Ständige Vertretung, Schülerverwaltung/SVWS, Haushalt, Fahrten, zentrale Terminsteuerung.", "A_GVP_LEITUNG", None, None,
         "§ 60 SchulG, § 32 ADO", "Schulaufsicht", 1, 1, 10.0, "Leitungszeit", "besetzt", None, "900", 2, "SVWS", [("P_009", "Leitung", 10.0)]),
        ("A_GVP_PLANUNG", "Stundenplan-, Vertretungs- und Klausurorganisation", "Funktion", "Funktionsstelle mit genehmigtem Aufgabenkatalog", "1.1 Schulleitung",
         "Stunden-, Vertretungs-, Raum-, Aufsichts- und Klausurplanung.", "A_GVP_LEITUNG", None, None,
         "BASS 21-02 Nr. 5, Nr. 7 Nr. 1.1", "Schulaufsicht", 1, 1, 6.0, "Anrechnungsstunden der Schule", "besetzt", None, "910", 3, "SVWS", [("P_010", "Leitung", 4.0), ("P_017", "Stellvertretung", 2.0)]),
        ("A_GVP_SVWS", "Administration SVWS / SchILD und Schulstatistik", "organisatorische Sonderaufgabe", "Beförderungsamt", "1.1 Schulleitung",
         "Datenpflege, Zeugnisverfahren, Schulstatistik und Schnittstellen.", "A_GVP_STELLV", None, None,
         "BASS 21-02 Nr. 7 Nr. 1.1", "Schulleitung", 1, 1, 2.0, "Anrechnungsstunden der Schule", "besetzt", None, None, None, "Werkzeug", [("P_018", "Leitung", 2.0)]),
        ("A_GVP_TERMIN_NN", "Technische Pflege Schulkalender (NN – offen)", "organisatorische Sonderaufgabe", "dauerhaft übertragen", "1.1 Schulleitung",
         "Pflege bestätigter schulweiter Termine zur Unterstützung der Terminsteuerung.", "A_GVP_STELLV", None, None,
         "Geschäftsverteilungsplan", "Schulleitung", 1, 0, 0.5, "Anrechnungsstunden der Schule", "offen_nn", None, None, None, "Werkzeug", []),

        # 1.2 Fachbereichskoordination (BASS 21-02 Nr. 7 Nr. 1.2 – an größeren Gymnasien auf Teilbereiche bezogen)
        ("A_GVP_KOO_SPR", "Teilbereichskoordination Sprachen und Künste", "Funktion", "Funktionsstelle mit genehmigtem Aufgabenkatalog", "1.2 Fachbereichskoordination",
         "Koordination schulinterner Lehrpläne, Fachkonferenzen und Übergänge in Sprachen und Künsten.", "A_GVP_LEITUNG", None, None,
         "BASS 21-02 Nr. 7 Nr. 1.2", "Schulaufsicht", 1, 0, 2.0, "Anrechnungsstunden der Schule", "besetzt", None, None, None, "Werkzeug", [("P_011", "Leitung", 2.0)]),
        ("A_GVP_KOO_GES", "Teilbereichskoordination Gesellschaftswissenschaften", "Funktion", "Beförderungsamt", "1.2 Fachbereichskoordination",
         "Koordination der Fächer im gesellschaftswissenschaftlichen Teilbereich.", "A_GVP_LEITUNG", None, "Z_DEMOK",
         "BASS 21-02 Nr. 7 Nr. 1.2", "Schulleitung", 1, 0, 1.5, "Anrechnungsstunden der Schule", "besetzt", None, None, None, "Werkzeug", [("P_019", "Leitung", 1.5)]),
        ("A_GVP_KOO_MINT", "Teilbereichskoordination Mathematik und Naturwissenschaften", "Funktion", "Funktionsstelle mit genehmigtem Aufgabenkatalog", "1.2 Fachbereichskoordination",
         "Koordination des mathematisch-naturwissenschaftlichen Teilbereichs und der MINT-Schwerpunkte.", "A_GVP_LEITUNG", None, "Z_MINT",
         "BASS 21-02 Nr. 7 Nr. 1.2", "Schulaufsicht", 1, 0, 2.0, "Anrechnungsstunden der Schule", "besetzt", None, None, None, "Werkzeug", [("P_012", "Leitung", 2.0)]),

        # 1.3 Stufenkoordinationen & Beratung (BASS 21-02 Nr. 7 Nr. 1.3)
        ("A_GVP_STUFE_56", "Erprobungsstufenkoordination (Jg. 5–6)", "Funktion", "Funktionsstelle mit genehmigtem Aufgabenkatalog", "1.3 Stufenkoordination",
         "Aufnahme Jg. 5, Übergang Grundschule, Erprobungsstufenkonferenzen, Wahl 2. Fremdsprache.", "A_GVP_LEITUNG", None, None,
         "§ 35 Abs. 2 ADO, BASS 21-02 Nr. 7 Nr. 1.3", "Schulaufsicht", 1, 1, 3.0, "Anrechnungsstunden der Schule", "besetzt", None, None, None, "Werkzeug", [("P_013", "Leitung", 3.0)]),
        ("A_GVP_STUFE_710", "Koordination Jahrgänge 7–10 (Mittelstufe)", "Funktion", "Funktionsstelle mit genehmigtem Aufgabenkatalog", "1.3 Stufenkoordination",
         "Lernstand 8, Differenzierungswahl, ZP10, Seiteneinstieg, Übergang Sek II.", "A_GVP_LEITUNG", None, None,
         "§ 35 ADO, BASS 21-02 Nr. 7 Nr. 1.3", "Schulaufsicht", 1, 1, 4.0, "Anrechnungsstunden der Schule", "besetzt", None, None, None, "Werkzeug", [("P_014", "Leitung", 3.0), ("P_020", "Stellvertretung", 1.0)]),
        ("A_GVP_STUFE710_NN", "Operative Mitarbeit Jahrgänge 7–10 (NN – offen)", "organisatorische Sonderaufgabe", "dauerhaft übertragen", "1.3 Stufenkoordination",
         "Unterstützung wiederkehrender Mittelstufenprozesse und Dokumentation.", "A_GVP_STUFE_710", None, None,
         "Geschäftsverteilungsplan", "Schulleitung", 1, 0, 1.0, "Anrechnungsstunden der Schule", "offen_nn", None, None, None, "Werkzeug", []),
        ("A_GVP_STUFE_S2", "Koordination gymnasiale Oberstufe (EF–Q2)", "Funktion", "Funktionsstelle mit genehmigtem Aufgabenkatalog", "1.3 Stufenkoordination",
         "Kurswahlen, Blockung, Laufbahnkontrolle, Zentrale Klausuren EF, Abiturorganisation.", "A_GVP_LEITUNG", None, None,
         "§ 35 ADO, § 5 Abs. 2 APO-GOSt", "Schulaufsicht", 1, 1, 4.0, "Anrechnungsstunden der Schule", "besetzt", None, None, None, "Werkzeug", [("P_015", "Leitung", 4.0)]),
        ("A_GVP_JGL", "Jahrgangsstufenleitung / Oberstufenberatung (Team)", "Funktion", "dauerhaft übertragen", "1.3 Stufenkoordination",
         "Laufbahnberatung und -kontrolle je Oberstufenjahrgang (EF, Q1, Q2).", "A_GVP_STUFE_S2", None, None,
         "§ 5 Abs. 2 APO-GOSt, § 19 ADO", "Schulleitung", 6, 0, 9.0, "Anrechnungsstunden der Schule", "besetzt", None, "920", 4, "SVWS",
         [("P_034", "Leitung", 1.5), ("P_035", "Mitarbeit", 1.5), ("P_036", "Mitarbeit", 1.5), ("P_037", "Mitarbeit", 1.5), ("P_038", "Mitarbeit", 1.5), ("P_039", "Mitarbeit", 1.5)]),
        ("A_GVP_KL", "Klassenleitung (Sekundarstufe I)", "Klassenleitung", "dauerhaft übertragen", "1.3 Stufenkoordination",
         "Pädagogische und organisatorische Leitung einer Klasse in Sek I (Klasse steht in einsatz.detail).", "A_GVP_STUFE_56", None, None,
         "§ 18 ADO, § 71 SchulG", "Schulleitung", 26, 26, 0.0, None, "besetzt", None, None, 5, "SVWS", []),

        # 1.4 Büchereien & Sammlungen
        ("A_GVP_BIB", "Schülerbücherei und Leseförderung", "pädagogische Sonderaufgabe", "Beförderungsamt", "1.4 Büchereien/Sammlungen",
         "Bestandspflege der Schülerbücherei und Koordination der Leseförderung.", "A_GVP_LEITUNG", None, "Z_FOERD",
         "BASS 21-02 Nr. 7 Nr. 1.4", "Schulleitung", 1, 1, 1.0, "Anrechnungsstunden der Schule", "besetzt", None, None, None, "Werkzeug", [("P_023", "Leitung", 1.0)]),
        ("A_GVP_BUCH", "Lernmittel- und Schulbuchverwaltung", "organisatorische Sonderaufgabe", "dauerhaft übertragen", "1.4 Büchereien/Sammlungen",
         "Bestellung, Ausgabe, Rücknahme und Bestandsführung der Schulbücher.", "A_GVP_STELLV", None, None,
         "BASS 21-02 Nr. 7 Nr. 1.4", "Schulleitung", 1, 1, 1.5, "Anrechnungsstunden der Schule", "besetzt", None, None, None, "Werkzeug", [("P_040", "Leitung", 1.5)]),
        ("A_GVP_SAM_CH", "Sammlungsleitung Chemie", "organisatorische Sonderaufgabe", "dauerhaft übertragen", "1.4 Büchereien/Sammlungen",
         "Bestand, Beschaffung und sichere Organisation der Chemiesammlung.", "A_GVP_KOO_MINT", "F_CH", None,
         "BASS 21-02 Nr. 7 Nr. 1.4", "Schulleitung", 1, 1, 1.0, "Anrechnungsstunden der Schule", "uebergabe_laeuft", "Q_LB_CH_S1", None, None, "Werkzeug",
         [("P_001", "Leitung", 1.0), ("P_002", "Stellvertretung", 0.0)]),
        ("A_GVP_SAM_BI", "Sammlungsleitung Biologie", "organisatorische Sonderaufgabe", "dauerhaft übertragen", "1.4 Büchereien/Sammlungen",
         "Bestand und Einsatzbereitschaft der Biologiesammlung.", "A_GVP_KOO_MINT", "F_BI", None,
         "BASS 21-02 Nr. 7 Nr. 1.4", "Schulleitung", 1, 1, 1.0, "Anrechnungsstunden der Schule", "besetzt", "Q_LB_BI_S1", None, None, "Werkzeug",
         [("P_066", "Leitung", 1.0)]),
        ("A_GVP_SAM_PH", "Sammlungsleitung Physik", "organisatorische Sonderaufgabe", "dauerhaft übertragen", "1.4 Büchereien/Sammlungen",
         "Bestand und sichere Organisation der Physiksammlung.", "A_GVP_KOO_MINT", "F_PH", None,
         "BASS 21-02 Nr. 7 Nr. 1.4", "Schulleitung", 1, 1, 1.0, "Anrechnungsstunden der Schule", "besetzt", "Q_LB_PH_S1", None, None, "Werkzeug",
         [("P_050", "Leitung", 1.0)]),
        ("A_GVP_SAM_KU", "Sammlungsleitung Kunst", "organisatorische Sonderaufgabe", "dauerhaft übertragen", "1.4 Büchereien/Sammlungen",
         "Verwaltung der Kunstsammlung und Fachräume.", "A_GVP_KOO_SPR", "F_KU", None,
         "BASS 21-02 Nr. 7 Nr. 1.4", "Schulleitung", 1, 0, 0.5, "Anrechnungsstunden der Schule", "besetzt", "Q_LB_KU_S1", None, None, "Werkzeug",
         [("P_043", "Leitung", 0.5)]),

        # 1.5 Fächerübergreifende Schwerpunkte & Pflichtfunktionen
        ("A_GVP_BO", "Koordination Berufliche Orientierung", "Funktion", "Beförderungsamt", "1.5 Fächerübergreifende Schwerpunkte",
         "Koordination von KAoA, Praktika, Berufs- und Studienorientierung.", "A_GVP_STELLV", None, None,
         "BASS 12-21 Nr. 1, BASS 21-02 Nr. 7 Nr. 1.5", "Schulleitung", 2, 0, 2.0, "Anrechnungsstunden der Schule", "besetzt", None, None, None, "Werkzeug",
         [("P_024", "Leitung", 1.0), ("P_025", "Mitarbeit", 1.0)]),
        ("A_GVP_VERK", "Verkehrserziehung und Mobilitätsbildung", "pädagogische Sonderaufgabe", "dauerhaft übertragen", "1.5 Fächerübergreifende Schwerpunkte",
         "Koordination der Verkehrserziehung und Radfahrausbildung.", "A_GVP_STELLV", None, None,
         "BASS 21-02 Nr. 7 Nr. 1.5", "Schulleitung", 1, 0, 0.0, None, "besetzt", None, None, None, "Werkzeug", [("P_047", "Leitung", 0.0)]),
        ("A_GVP_SUCHT", "Gesundheitserziehung und Suchtprävention", "pädagogische Sonderaufgabe", "dauerhaft übertragen", "1.5 Fächerübergreifende Schwerpunkte",
         "Vorbereitung und Durchführung von Präventionsangeboten.", "A_GVP_STELLV", None, None,
         "BASS 21-02 Nr. 7 Nr. 1.5", "Schulleitung", 2, 0, 0.5, "Anrechnungsstunden der Schule", "besetzt", None, None, None, "Werkzeug",
         [("P_048", "Leitung", 0.5), ("P_049", "Mitarbeit", 0.0)]),
        ("A_GVP_SICH", "Sicherheitsbeauftragte (Unfallverhütung, Brandschutz, Erste Hilfe)", "Beauftragung mit Rechtspflicht", "schriftlich bestellt", "1.5 Fächerübergreifende Schwerpunkte",
         "Beratung der Schulleitung bei Unfallverhütung, Brandschutz, Räumungsübungen und Erster Hilfe.", "A_GVP_LEITUNG", None, None,
         "§ 22 SGB VII, BASS 18-21 Nr. 1", "Schulleitung", 1, 1, 1.0, "Anrechnungsstunden der Schule", "besetzt", "Q_SICHER", "930", 6, "SVWS",
         [("P_028", "Leitung", 1.0)]),
        ("A_GVP_GEFAHR", "Beauftragung für Gefahrstoffe", "Beauftragung mit Rechtspflicht", "schriftlich bestellt", "1.5 Fächerübergreifende Schwerpunkte",
         "Gefahrstoffverzeichnis, Sicherheitsunterweisungen und Entsorgung nach RISU-NRW.", "A_GVP_LEITUNG", None, None,
         "RISU-NRW (BASS 18-29 Nr. 5)", "Schulleitung", 1, 0, 1.0, "Leitungszeit", "besetzt", "Q_GEFAHR", None, None, "Werkzeug",
         [("P_001", "Leitung", 1.0)]),
        ("A_GVP_STRAHL", "Strahlenschutzbeauftragte (Physik)", "Beauftragung mit Rechtspflicht", "schriftlich bestellt", "1.5 Fächerübergreifende Schwerpunkte",
         "Wahrnehmung der Strahlenschutzaufgaben für vorhandene Schulgeräte/-stoffe.", "A_GVP_LEITUNG", "F_PH", None,
         "§§ 69, 70 StrlSchG, RISU-NRW", "Schulträger", 1, 1, 0.5, "Leitungszeit", "besetzt", "Q_STRAHL", None, None, "Werkzeug",
         [("P_004", "Leitung", 0.5), ("P_050", "Stellvertretung", 0.0)]),
        ("A_GVP_GLEICH", "Ansprechpartnerin für Gleichstellungsfragen", "Beauftragung mit Rechtspflicht", "schriftlich bestellt", "1.5 Fächerübergreifende Schwerpunkte",
         "Mitwirkung in gleichstellungsrelevanten Personal- und Organisationsfragen.", "A_GVP_LEITUNG", None, None,
         "§ 15a LGG, § 59 Abs. 5 SchulG", "Schulleitung", 1, 1, 1.0, "Anrechnungsstunden der Schule", "besetzt", None, "935", 7, "SVWS",
         [("P_026", "Leitung", 1.0), ("P_027", "Stellvertretung", 0.0)]),
        ("A_GVP_ABB", "Ausbildungsbeauftragte (Vorbereitungsdienst)", "Beauftragung mit Rechtspflicht", "dauerhaft übertragen", "1.5 Fächerübergreifende Schwerpunkte",
         "Koordination der Ausbildung von Lehramtsanwärterinnen und -anwärtern mit dem ZfsL.", "A_GVP_LEITUNG", None, None,
         "§ 15 OVP, § 13 Abs. 7 OVP", "Schulleitung", 2, 0, 4.0, "zweckgebunden", "besetzt", None, "940", 8, "SVWS",
         [("P_029", "Leitung", 2.0), ("P_030", "Mitarbeit", 2.0)]),
        ("A_GVP_DIGI", "Digitalisierungsbeauftragte und IT-Koordination", "Beauftragung mit Rechtspflicht", "Beförderungsamt", "1.5 Fächerübergreifende Schwerpunkte",
         "Medienkonzept, pädagogische Digitalisierung, Geräte- und Plattformkoordination.", "A_GVP_LEITUNG", None, "Z_DIGI",
         "BASS 12-21 Nr. 20", "Schulleitung", 1, 1, 1.0, "zweckgebunden", "in_ausschreibung", "Q_DIGI_Q", "960", 9, "SVWS",
         [("P_016", "Leitung", 1.0)]),
        ("A_GVP_BERAT", "Beratungslehrkräfte und Krisenteam / Schutzkonzept", "pädagogische Sonderaufgabe", "Beförderungsamt", "1.5 Fächerübergreifende Schwerpunkte",
         "Psychosoziale Beratung, Fortschreibung Schutzkonzept, Organisation Krisenteam.", "A_GVP_STELLV", None, None,
         "§ 9 Abs. 4 ADO, BASS 12-21 Nr. 4, § 42 Abs. 6 SchulG", "Schulleitung", 2, 1, 3.0, "Anrechnungsstunden der Schule", "besetzt", "Q_BERAT", None, None, "Werkzeug",
         [("P_021", "Leitung", 1.5), ("P_022", "Mitarbeit", 1.5)]),
        ("A_GVP_FORTB", "Fortbildungsplanung und -koordination", "organisatorische Sonderaufgabe", "dauerhaft übertragen", "1.5 Fächerübergreifende Schwerpunkte",
         "Bedarfserhebung, Fortbildungsübersicht und Organisation schulinterner Fortbildungen.", "A_GVP_LEITUNG", None, None,
         "§ 59 Abs. 6 SchulG", "Schulleitung", 1, 0, 0.5, "Anrechnungsstunden der Schule", "besetzt", None, None, None, "Werkzeug", [("P_031", "Leitung", 0.5)]),

        # 2 Schulspezifische Schwerpunkte & Externes Personal
        ("A_GVP_NACHMITTAG", "Koordination Nachmittagsangebot und Kooperationen", "pädagogische Sonderaufgabe", "Beförderungsamt", "2 Schulspezifische Schwerpunkte",
         "Organisation außerunterrichtlicher Angebote, Kooperationen, Mensa und schulweiter Veranstaltungen.", "A_GVP_LEITUNG", None, None,
         "BASS 21-02 Nr. 7 Nr. 2", "Schulleitung", 1, 1, 2.0, "Anrechnungsstunden der Schule", "besetzt", None, None, None, "Werkzeug", [("P_016", "Leitung", 2.0)]),
        ("A_GVP_NACHMITTAG_NN", "Mitarbeit Nachmittagsangebot (NN – offen)", "organisatorische Sonderaufgabe", "dauerhaft übertragen", "2 Schulspezifische Schwerpunkte",
         "Operative Unterstützung außerunterrichtlicher Angebote und Partnerkommunikation.", "A_GVP_NACHMITTAG", None, None,
         "Geschäftsverteilungsplan", "Schulleitung", 1, 0, 1.0, "Anrechnungsstunden der Schule", "offen_nn", None, None, None, "Werkzeug", []),
        ("A_GVP_INKL", "Koordination Inklusion und Nachteilsausgleiche", "pädagogische Sonderaufgabe", "Beförderungsamt", "2 Schulspezifische Schwerpunkte",
         "Fachliche Prüfung und Vorbereitung von Nachteilsausgleichen, Beratung Gemeinsames Lernen.", "A_GVP_STUFE_56", None, "Z_FOERD",
         "BASS 21-02 Nr. 7 Nr. 2", "Schulleitung", 1, 1, 1.5, "Anrechnungsstunden der Schule", "besetzt", None, None, None, "Werkzeug", [("P_032", "Leitung", 1.5)]),
        ("A_GVP_SPRACH", "Koordination Sprachförderung und Neuzugewanderte", "pädagogische Sonderaufgabe", "Beförderungsamt", "2 Schulspezifische Schwerpunkte",
         "Aufnahmevorbereitung, Förderplanung und sprachliche Integration.", "A_GVP_STUFE_710", None, "Z_FOERD",
         "BASS 21-02 Nr. 7 Nr. 2", "Schulleitung", 1, 0, 1.5, "Anrechnungsstunden der Schule", "besetzt", None, None, None, "Werkzeug", [("P_033", "Leitung", 1.5)]),
        ("A_GVP_JUFO", "Betreuung „Jugend forscht“ und MINT-Wettbewerbe", "AG", "dauerhaft übertragen", "2 Schulspezifische Schwerpunkte",
         "Begleitung von Projektgruppen und Wettbewerbsorganisation im MINT-Bereich.", "A_GVP_KOO_MINT", "F_CH", "Z_MINT",
         "Schulprogramm", "Schulleitung", 1, 0, 0.5, "Anrechnungsstunden der Schule", "besetzt", None, None, None, "Werkzeug", [("P_001", "Leitung", 0.5)]),
        ("A_GVP_EVAL", "Schulweite Evaluation und Qualitätsentwicklung", "organisatorische Sonderaufgabe", "Beförderungsamt", "2 Schulspezifische Schwerpunkte",
         "Planung, Durchführung und Auswertung schulweiter Evaluationen.", "A_GVP_LEITUNG", None, "Z_DIGI",
         "BASS 21-02 Nr. 7 Nr. 2", "Schulleitung", 1, 0, 1.0, "Anrechnungsstunden der Schule", "besetzt", None, None, None, "Werkzeug", [("P_023", "Leitung", 1.0)]),
        ("A_GVP_AUST", "Koordination Schüleraustausch und Partnerschulen", "pädagogische Sonderaufgabe", "dauerhaft übertragen", "2 Schulspezifische Schwerpunkte",
         "Organisation der internationalen Austauschprogramme.", "A_GVP_KOO_SPR", None, None,
         "BASS 21-02 Nr. 7 Nr. 2", "Schulleitung", 1, 1, 0.5, "Anrechnungsstunden der Schule", "besetzt", None, None, None, "Werkzeug", [("P_044", "Leitung", 0.5)]),
        ("A_GVP_HP", "Homepage-Redaktion und Öffentlichkeitsarbeit", "organisatorische Sonderaufgabe", "dauerhaft übertragen", "2 Schulspezifische Schwerpunkte",
         "Pflege von Schulhomepage, Newsletter und Jahresdokumentation.", "A_GVP_STELLV", None, None,
         "Geschäftsverteilungsplan", "Schulleitung", 2, 0, 1.0, "Anrechnungsstunden der Schule", "besetzt", None, None, None, "Werkzeug",
         [("P_045", "Leitung", 0.5), ("P_046", "Mitarbeit", 0.5)]),
        ("A_GVP_SOZ", "Schulsozialarbeit", "pädagogische Sonderaufgabe", "extern/Träger", "2 Schulspezifische Schwerpunkte",
         "Sozialpädagogische Beratung, Prävention und Vernetzung mit Jugendhilfe.", "A_GVP_STELLV", None, None,
         "Schulträger / Jugendhilfe", "Schulträger", 2, 0, 0.0, None, "besetzt", None, None, None, "Werkzeug",
         [("P_079", "Leitung", 0.0), ("P_080", "Mitarbeit", 0.0)]),
        ("A_GVP_SEK", "Schulsekretariat", "organisatorische Sonderaufgabe", "extern/Träger", "1.1 Schulleitung",
         "Laufende Schulverwaltung, Schülerakten und Anlaufstelle.", "A_GVP_STELLV", None, None,
         "Schulträger", "Schulträger", 2, 0, 0.0, None, "besetzt", None, None, None, "Werkzeug",
         [("P_081", "Leitung", 0.0), ("P_082", "Mitarbeit", 0.0)]),
        ("A_GVP_HM", "Hausmeisterei und Gebäudebetrieb", "organisatorische Sonderaufgabe", "extern/Träger", "1.1 Schulleitung",
         "Gebäudebetrieb, laufende Mängelbehebung und Schließdienst.", "A_GVP_STELLV", None, None,
         "Schulträger", "Schulträger", 1, 0, 0.0, None, "besetzt", None, None, None, "Werkzeug", [("P_083", "Leitung", 0.0)]),
        ("A_GVP_MPT", "Multiprofessionelles Team (Lernförderung)", "pädagogische Sonderaufgabe", "extern/Träger", "2 Schulspezifische Schwerpunkte",
         "Unterstützung im Gemeinsamen Lernen und in der Lernförderung.", "A_GVP_INKL", None, "Z_FOERD",
         "Land NRW", "Schulleitung", 1, 0, 0.0, None, "besetzt", None, None, None, "Werkzeug", [("P_084", "Leitung", 0.0)]),

        # Eigene Gliederung des Werkzeugs (nicht Teil von BASS 21-02 Nr. 7): Gremien & Wahlämter
        ("A_GVP_LR", "Lehrerrat (4-Jahres-Wahlperiode)", "Funktion", "Wahlamt", "Weitere: Gremien und Wahlämter",
         "Beteiligung und Beratung gemäß § 69 SchulG.", None, None, "Z_DEMOK",
         "§ 69 SchulG", "Wahl durch Lehrerkonferenz", 5, 0, 2.5, "Anrechnungsstunden der Schule", "besetzt", None, None, None, "Werkzeug",
         [("P_002", "Mitarbeit", 0.5), ("P_051", "Leitung", 0.5), ("P_052", "Mitarbeit", 0.5), ("P_053", "Mitarbeit", 0.5), ("P_054", "Mitarbeit", 0.5)]),
        ("A_GVP_SV", "Verbindungslehrkräfte der Schülervertretung", "Funktion", "Wahlamt", "Weitere: Gremien und Wahlämter",
         "Beratung und Unterstützung der Schülervertretung.", None, None, "Z_DEMOK",
         "§ 74 Abs. 7 SchulG", "Wahl durch Schülerrat", 2, 0, 1.0, "Anrechnungsstunden der Schule", "besetzt", None, None, None, "Werkzeug",
         [("P_056", "Leitung", 0.5), ("P_057", "Mitarbeit", 0.5)]),
        ("A_GVP_SK", "Vertretung der Lehrkräfte in der Schulkonferenz", "Funktion", "Wahlamt", "Weitere: Gremien und Wahlämter",
         "Gewählte Lehrkräftevertretung in der Schulkonferenz.", None, None, "Z_DEMOK",
         "§ 68 Abs. 4, § 66 SchulG", "Wahl durch Lehrerkonferenz", 6, 0, 0.0, None, "besetzt", None, None, None, "Werkzeug",
         [("P_058", "Leitung", 0.0), ("P_059", "Mitarbeit", 0.0), ("P_060", "Mitarbeit", 0.0), ("P_061", "Mitarbeit", 0.0), ("P_062", "Mitarbeit", 0.0), ("P_063", "Mitarbeit", 0.0)]),
    ]

    einsatz = []
    besetzungsvorgang = []
    einsatz_counter = 0
    vorgang_counter = 0
    gvp_sort_counter = Counter()
    def next_e_id() -> str:
        nonlocal einsatz_counter
        einsatz_counter += 1
        return f"E_{einsatz_counter:04d}"

    def next_v_id() -> str:
        nonlocal vorgang_counter
        vorgang_counter += 1
        return f"BV_{vorgang_counter:04d}"

    anr_by_person = defaultdict(float)

    for (aid, bez, art, fart, gvp_b, beschr, parent, fid, zid, fund, bes_d,
         sp, sv, anr_v, anr_aus, bstat, qreq, asd_anr, svws_fid, fuehr_q, assigns) in gvp_specs:
        gvp_sort_counter[gvp_b] += 10
        aufgabe.append({
            "aufgabe_id": aid, "bezeichnung": bez, "art": art, "funktionsart": fart,
            "gvp_bereich": gvp_b, "gvp_sortierung": gvp_sort_counter[gvp_b], "aufgabenbeschreibung": beschr,
            "uebergeordnete_aufgabe_id": parent, "fach_id": fid, "stufe": None,
            "ziel_id": zid, "fundstelle": fund, "besetzung_durch": bes_d,
            "asd_anrechnungsgrund": asd_anr, "fuehrende_quelle": fuehr_q, "svws_funktion_id": svws_fid,
            "aktiv": True, **meta("SVWS-Extraktor" if fuehr_q == "SVWS" else "Schulleitung"),
        })
        if qreq:
            voraussetzung.append({"aufgabe_id": aid, "qualifikation_id": qreq, "pflicht": True, **meta("Katalog")})
        for p_id in ("2026/27-1", "2027/28-1", "2027/28-2"):
            sp_p = 27 if (aid == "A_GVP_KL" and p_id.startswith("2027/28")) else sp
            sv_p = 27 if (aid == "A_GVP_KL" and p_id.startswith("2027/28")) else sv
            bstat_p = "in_ausschreibung" if (aid == "A_GVP_SOZ" and p_id == "2027/28-2") else bstat
            z_art_b = "importiert" if (p_id == "2026/27-1" and fuehr_q == "SVWS") else "geplant"
            bedarf.append({
                "aufgabe_id": aid, "plan_id": p_id, "soll_stunden": 0.0,
                "soll_personen": sp_p, "soll_vertretung": sv_p,
                "anrechnung_vorgesehen": anr_v, "anrechnung_aus": anr_aus,
                "herkunft": "Rechtspflicht" if "Rechtspflicht" in art or "Wahlamt" in fart else ("Schulprogramm" if zid else "Organisation"),
                "sicherheit": "feststehend", "berechnung": None, "zeilenart": z_art_b, **meta("Schulleitung"),
            })
            if bstat_p in ("in_ausschreibung", "uebergabe_laeuft"):
                besetzungsvorgang.append({
                    "vorgang_id": next_v_id(), "aufgabe_id": aid, "plan_id": p_id, "status": bstat_p,
                    "ausschreibung_am": "2026-10-01" if bstat_p == "in_ausschreibung" else None,
                    "besetzt_ab": "2027-08-01" if aid == "A_GVP_DIGI" else ("2028-02-01" if aid == "A_GVP_SOZ" else None),
                    "uebergabe_bis": "2028-07-31" if bstat_p == "uebergabe_laeuft" else None,
                    "notiz": "Tandem-Übergabe vor Ruhestand HOF" if aid == "A_GVP_SAM_CH" else "Nachbesetzung / Ausschreibung läuft",
                    **meta("Schulleitung"),
                })
        for pid, rolle, anr_std in assigns:
            anr_by_person[pid] += anr_std
            for p_id in ("2026/27-1", "2027/28-1", "2027/28-2"):
                # P_079 (Schulsozialarbeit befristet bis 31.12.2027) fehlt in 2027/28-2!
                if pid == "P_079" and p_id == "2027/28-2":
                    continue
                if aid == "A_GVP_LR":
                    beg_am, end_am = "2024-08-01", "2028-07-31"
                elif fart == "Wahlamt":
                    beg_am = "2026-08-01" if p_id == "2026/27-1" else "2027-08-01"
                    end_am = "2027-07-31" if p_id == "2026/27-1" else "2028-07-31"
                else:
                    beg_am, end_am = "2024-08-01", None
                z_art_e = "importiert" if (p_id == "2026/27-1" and fuehr_q == "SVWS") else "geplant"
                einsatz.append({
                    "einsatz_id": next_e_id(),
                    "person_id": pid, "aufgabe_id": aid, "plan_id": p_id, "rolle": rolle,
                    "unterrichtsstunden": 0.0, "doppelbesetzung_std": 0.0,
                    "anrechnungsstunden": anr_std, "anrechnung_aus": anr_aus if anr_std > 0 else None,
                    "detail": "", "beginnt_am": beg_am, "endet_am": end_am,
                    "zeilenart": z_art_e,
                    **meta("SVWS-Extraktor" if z_art_e == "importiert" else "Werkzeug"),
                })

    # 20 Fachkonferenzvorsitze (jährliches Wahlamt, je Fach eine Aufgabe, eigene Werkzeuggruppe!)
    for idx, (krz, bez, fg, _, _) in enumerate(faecher_spec):
        aid = f"A_FKV_{krz}"
        parent = "A_GVP_KOO_SPR" if fg == "AF I" else ("A_GVP_KOO_GES" if fg == "AF II" else "A_GVP_KOO_MINT")
        gvp_sort_counter["Weitere: Gremien und Wahlämter"] += 10
        aufgabe.append({
            "aufgabe_id": aid, "bezeichnung": f"Vorsitz der Fachkonferenz {bez}", "art": "Funktion",
            "funktionsart": "Wahlamt", "gvp_bereich": "Weitere: Gremien und Wahlämter",
            "gvp_sortierung": gvp_sort_counter["Weitere: Gremien und Wahlämter"],
            "aufgabenbeschreibung": f"Einberufung und Leitung der Fachkonferenz {bez}, schulinterne Lehrpläne.",
            "uebergeordnete_aufgabe_id": parent, "fach_id": f"F_{krz}", "stufe": None,
            "ziel_id": None, "fundstelle": "§ 70 Abs. 1 SchulG", "besetzung_durch": "Wahl durch Fachkonferenz",
            "asd_anrechnungsgrund": None, "fuehrende_quelle": "Werkzeug", "svws_funktion_id": None,
            "aktiv": True, **meta("Schulleitung"),
        })
        for p_id in ("2026/27-1", "2027/28-1", "2027/28-2"):
            bedarf.append({
                "aufgabe_id": aid, "plan_id": p_id, "soll_stunden": 0.0,
                "soll_personen": 1, "soll_vertretung": 1,
                "anrechnung_vorgesehen": 0.0, "anrechnung_aus": None,
                "herkunft": "Rechtspflicht", "sicherheit": "feststehend", "berechnung": None,
                "zeilenart": "geplant", **meta("Schulleitung"),
            })
        # Suche eine Lehrkraft mit diesem Fach (für Chemie explizit HOF = P_001!)
        holder = "P_001" if krz == "CH" else next(
            pid for pid, tm in teacher_meta.items() if krz in (tm["f1"], tm["f2"]) and pid not in ("P_006", "P_007")
        )
        for p_id in ("2026/27-1", "2027/28-1", "2027/28-2"):
            einsatz.append({
                "einsatz_id": next_e_id(),
                "person_id": holder, "aufgabe_id": aid, "plan_id": p_id, "rolle": "Leitung",
                "unterrichtsstunden": 0.0, "doppelbesetzung_std": 0.0,
                "anrechnungsstunden": 0.0, "anrechnung_aus": None,
                "detail": "",
                "beginnt_am": "2026-08-01" if p_id == "2026/27-1" else "2027-08-01",
                "endet_am": "2027-07-31" if p_id == "2026/27-1" else "2028-07-31",
                "zeilenart": "geplant", **meta("Werkzeug"),
            })

    # Klassenleitungen für 2026/27-1 (26 Klassen, SVWS importiert) sowie 2027/28-1/-2 (27 Klassen, geplant)
    kl_candidates = [f"P_{k:03d}" for k in range(30, 74)]
    for p_id, jg_src, z_art_kl in [("2026/27-1", jg_2627, "importiert"), ("2027/28-1", jg_2728, "geplant"), ("2027/28-2", jg_2728, "geplant")]:
        klassen_list = [f"{jg}{c}" for jg, _, z, _ in jg_src if z for c in "abcde"[:z]]
        for idx, kl in enumerate(klassen_list):
            lp = kl_candidates[idx % len(kl_candidates)]
            sp = kl_candidates[(idx + 22) % len(kl_candidates)]
            einsatz.append({
                "einsatz_id": next_e_id(),
                "person_id": lp, "aufgabe_id": "A_GVP_KL", "plan_id": p_id, "rolle": "Leitung",
                "unterrichtsstunden": 0.0, "doppelbesetzung_std": 0.0, "anrechnungsstunden": 0.0,
                "anrechnung_aus": None, "detail": kl, "beginnt_am": "2026-08-01" if p_id == "2026/27-1" else "2027-08-01",
                "endet_am": None, "zeilenart": z_art_kl, **meta("SVWS-Extraktor" if z_art_kl == "importiert" else "Schulleitung"),
            })
            einsatz.append({
                "einsatz_id": next_e_id(),
                "person_id": sp, "aufgabe_id": "A_GVP_KL", "plan_id": p_id, "rolle": "Stellvertretung",
                "unterrichtsstunden": 0.0, "doppelbesetzung_std": 0.0, "anrechnungsstunden": 0.0,
                "anrechnung_aus": None, "detail": kl, "beginnt_am": "2026-08-01" if p_id == "2026/27-1" else "2027-08-01",
                "endet_am": None, "zeilenart": z_art_kl, **meta("SVWS-Extraktor" if z_art_kl == "importiert" else "Schulleitung"),
            })

    # ------------------------------------------------------------------
    # 7. Lerngruppen, Zuteilungen & Unterrichts-Bedarf (2026/27-1 & 2027/28)
    # ------------------------------------------------------------------
    lerngruppe = []
    zuteilung = []
    fachrahmen = []
    fachschaftsstatus = []

    lg_counter = 0
    def next_lg_id() -> str:
        nonlocal lg_counter
        lg_counter += 1
        return f"LG_{lg_counter:04d}"

    # 7a. Alle Sek-I-Klassenverband-Lerngruppen aus Stundentafel
    # Gültiger Plan (2026/27-1): nur im 1. HJ aktive Gruppen.
    # Planungs-Jahrespaar (2027/28-1 <-> 2027/28-2): jede geplante Lerngruppe hängt genau EINMAL am führenden Planstand 2027/28-1 mit gilt_in!
    gilt_map = {"beide": "beide", "nur das erste": "nur 1. HJ", "nur das zweite": "nur 2. HJ"}

    def generate_s1_groups(plan_id: str, jg_list: list, zeilenart: str, full_year_pair: bool = False) -> list:
        groups = []
        z_map = {jg: z for jg, _, z, _ in jg_list if z}
        for krz, jg, ws, hj in st_rows:
            gilt = gilt_map[hj]
            if not full_year_pair and gilt == "nur 2. HJ":
                continue
            for c in "abcde"[:z_map[jg]]:
                lg = {
                    "lerngruppe_id": next_lg_id(),
                    "plan_id": plan_id,
                    "aufgabe_id": f"A_U_{krz}_S1",
                    "jahrgang": jg,
                    "bezeichnung": f"{jg}{c}",
                    "kursart": "Klassenverband",
                    "wochenstunden": float(ws),
                    "schuelerzahl": 27,
                    "gilt_in": gilt,
                    "kooperation": "nein",
                    "kooperationsschule": None,
                    "schiene": None,
                    "vorgaenger_id": None,
                    "zeilenart": zeilenart,
                    "svws_lerngruppe_id": f"SVWS_{plan_id}_{krz}_{jg}{c}" if zeilenart == "importiert" else None,
                    **meta("SVWS-Extraktor" if zeilenart == "importiert" else "Schulleitung"),
                }
                groups.append(lg)
        # Sek-I-Kurse: 2. Fremdsprache (F/L ab Jg 7), Religion/PP (5-10), WP II (9-10: S/IF/BI)
        for jg in ("7", "8", "9", "10"):
            z = z_map[jg]
            for krz, n_kurse, ws in [("F", 3 if z == 4 else 4, 4 if jg in ("7", "8") else 3), ("L", 2, 4 if jg in ("7", "8") else 3)]:
                for k in range(1, n_kurse + 1):
                    groups.append({
                        "lerngruppe_id": next_lg_id(), "plan_id": plan_id, "aufgabe_id": f"A_U_{krz}_S1",
                        "jahrgang": jg, "bezeichnung": f"{jg} {krz}{k}", "kursart": "Wahlpflichtkurs",
                        "wochenstunden": float(ws), "schuelerzahl": 23, "gilt_in": "beide",
                        "kooperation": "nein", "kooperationsschule": None, "schiene": f"FS2-{jg}",
                        "vorgaenger_id": None, "zeilenart": zeilenart,
                        "svws_lerngruppe_id": f"SVWS_{plan_id}_{krz}_{jg}K{k}" if zeilenart == "importiert" else None,
                        **meta("SVWS-Extraktor" if zeilenart == "importiert" else "Schulleitung"),
                    })
        for jg in ("5", "6", "7", "8", "9", "10"):
            z = z_map[jg]
            for krz, n_k in [("ER", 2), ("KR", 2 if z == 5 else 1), ("PL", 2)]:
                for k in range(1, n_k + 1):
                    groups.append({
                        "lerngruppe_id": next_lg_id(), "plan_id": plan_id, "aufgabe_id": f"A_U_{krz}_S1",
                        "jahrgang": jg, "bezeichnung": f"{jg} {krz}{k}", "kursart": "Wahlpflichtkurs",
                        "wochenstunden": 2.0, "schuelerzahl": 22, "gilt_in": "beide",
                        "kooperation": "nein", "kooperationsschule": None, "schiene": f"REL-{jg}",
                        "vorgaenger_id": None, "zeilenart": zeilenart,
                        "svws_lerngruppe_id": f"SVWS_{plan_id}_{krz}_{jg}K{k}" if zeilenart == "importiert" else None,
                        **meta("SVWS-Extraktor" if zeilenart == "importiert" else "Schulleitung"),
                    })
        for jg in ("9", "10"):
            for krz, n_k, ws in [("S", 2, 3.0), ("IF", 2, 3.0), ("BI", 1, 3.0)]:
                for k in range(1, n_k + 1):
                    groups.append({
                        "lerngruppe_id": next_lg_id(), "plan_id": plan_id, "aufgabe_id": f"A_U_{krz}_S1",
                        "jahrgang": jg, "bezeichnung": f"{jg} WP-{krz}-K{k}", "kursart": "Wahlpflichtkurs",
                        "wochenstunden": ws, "schuelerzahl": 22, "gilt_in": "beide",
                        "kooperation": "nein", "kooperationsschule": None, "schiene": f"WP2-{jg}",
                        "vorgaenger_id": None, "zeilenart": zeilenart,
                        "svws_lerngruppe_id": f"SVWS_{plan_id}_WP_{krz}_{jg}K{k}" if zeilenart == "importiert" else None,
                        **meta("SVWS-Extraktor" if zeilenart == "importiert" else "Schulleitung"),
                    })
        # Ergänzungs-/Förderstunden Sek I (Jg. 5–7 in D, M, E)
        for jg in ("5", "6", "7"):
            for krz in ("D", "M", "E"):
                for k in range(1, 3):
                    groups.append({
                        "lerngruppe_id": next_lg_id(), "plan_id": plan_id, "aufgabe_id": f"A_U_{krz}_S1",
                        "jahrgang": jg, "bezeichnung": f"{jg} Fö-{krz}{k}", "kursart": "Förderkurs",
                        "wochenstunden": 2.0, "schuelerzahl": 12, "gilt_in": "beide",
                        "kooperation": "nein", "kooperationsschule": None, "schiene": f"FOE-{jg}",
                        "vorgaenger_id": None, "zeilenart": zeilenart,
                        "svws_lerngruppe_id": f"SVWS_{plan_id}_FOE_{krz}_{jg}K{k}" if zeilenart == "importiert" else None,
                        **meta("SVWS-Extraktor" if zeilenart == "importiert" else "Schulleitung"),
                    })
        return groups

    # 7b. Sek-II-Kurse (EF, Q1, Q2, ~125 SuS je Jahrgang) – inkl. Chemie-Szenario + Kooperationskurs!
    s2_template = [
        # (krz, jg, kursart, anz, ws, sus_avg, koop)
        ("D", "EF", "Grundkurs", 5, 3.0, 25, "nein"), ("D", "Q1", "Leistungskurs", 2, 5.0, 22, "nein"), ("D", "Q1", "Grundkurs", 3, 3.0, 26, "nein"),
        ("D", "Q2", "Leistungskurs", 2, 5.0, 21, "nein"), ("D", "Q2", "Grundkurs", 3, 3.0, 25, "nein"),
        ("E", "EF", "Grundkurs", 5, 3.0, 25, "nein"), ("E", "Q1", "Leistungskurs", 3, 5.0, 22, "nein"), ("E", "Q1", "Grundkurs", 2, 3.0, 26, "nein"),
        ("E", "Q2", "Leistungskurs", 3, 5.0, 21, "nein"), ("E", "Q2", "Grundkurs", 2, 3.0, 25, "nein"),
        ("M", "EF", "Grundkurs", 5, 3.0, 26, "nein"), ("M", "Q1", "Leistungskurs", 3, 5.0, 21, "nein"), ("M", "Q1", "Grundkurs", 2, 3.0, 26, "nein"),
        ("M", "Q2", "Leistungskurs", 3, 5.0, 20, "nein"), ("M", "Q2", "Grundkurs", 2, 3.0, 25, "nein"),
        ("CH", "EF", "Grundkurs", 2, 3.0, 21, "nein"), ("CH", "Q1", "Leistungskurs", 1, 5.0, 15, "nein"), ("CH", "Q1", "Grundkurs", 1, 3.0, 19, "nein"),
        ("CH", "Q2", "Leistungskurs", 1, 5.0, 15, "nein"), ("CH", "Q2", "Grundkurs", 1, 3.0, 19, "nein"),
        ("BI", "EF", "Grundkurs", 4, 3.0, 24, "nein"), ("BI", "Q1", "Leistungskurs", 2, 5.0, 21, "nein"), ("BI", "Q1", "Grundkurs", 2, 3.0, 23, "nein"),
        ("BI", "Q2", "Leistungskurs", 2, 5.0, 20, "nein"), ("BI", "Q2", "Grundkurs", 2, 3.0, 22, "nein"),
        ("PH", "EF", "Grundkurs", 3, 3.0, 22, "nein"), ("PH", "Q1", "Leistungskurs", 1, 5.0, 17, "nein"), ("PH", "Q1", "Grundkurs", 2, 3.0, 20, "nein"),
        ("PH", "Q2", "Grundkurs", 2, 3.0, 19, "nein"),
        ("PH", "Q2", "Leistungskurs", 1, 5.0, 12, "Kurs an Partnerschule"),  # Kooperationskurs -> 0 eigene Std.!
        ("IF", "EF", "Grundkurs", 3, 3.0, 22, "nein"), ("IF", "Q1", "Leistungskurs", 1, 5.0, 16, "nein"), ("IF", "Q1", "Grundkurs", 1, 3.0, 20, "nein"),
        ("IF", "Q2", "Grundkurs", 2, 3.0, 18, "nein"),
        ("GE", "EF", "Grundkurs", 4, 3.0, 25, "nein"), ("GE", "Q1", "Leistungskurs", 2, 5.0, 20, "nein"), ("GE", "Q1", "Grundkurs", 2, 3.0, 25, "nein"),
        ("GE", "Q2", "Leistungskurs", 2, 5.0, 19, "nein"), ("GE", "Q2", "Grundkurs", 2, 3.0, 24, "nein"),
        ("SW", "EF", "Grundkurs", 3, 3.0, 25, "nein"), ("SW", "Q1", "Leistungskurs", 2, 5.0, 19, "nein"), ("SW", "Q1", "Grundkurs", 2, 3.0, 24, "nein"),
        ("SW", "Q2", "Leistungskurs", 1, 5.0, 18, "nein"), ("SW", "Q2", "Grundkurs", 2, 3.0, 24, "nein"),
        ("EK", "EF", "Grundkurs", 3, 3.0, 24, "nein"), ("EK", "Q1", "Leistungskurs", 1, 5.0, 20, "nein"), ("EK", "Q1", "Grundkurs", 2, 3.0, 22, "nein"),
        ("EK", "Q2", "Leistungskurs", 1, 5.0, 19, "nein"), ("EK", "Q2", "Grundkurs", 2, 3.0, 22, "nein"),
        ("PA", "EF", "Grundkurs", 3, 3.0, 23, "nein"), ("PA", "Q1", "Leistungskurs", 1, 5.0, 18, "nein"), ("PA", "Q1", "Grundkurs", 2, 3.0, 21, "nein"),
        ("PA", "Q2", "Leistungskurs", 1, 5.0, 18, "nein"), ("PA", "Q2", "Grundkurs", 1, 3.0, 20, "nein"),
        ("F", "EF", "Grundkurs", 3, 3.0, 20, "nein"), ("F", "Q1", "Leistungskurs", 1, 5.0, 16, "nein"), ("F", "Q1", "Grundkurs", 1, 3.0, 18, "nein"),
        ("F", "Q2", "Grundkurs", 2, 3.0, 17, "nein"),
        ("S", "EF", "Grundkurs", 3, 4.0, 23, "nein"), ("S", "Q1", "Grundkurs", 2, 4.0, 21, "nein"), ("S", "Q2", "Grundkurs", 2, 4.0, 20, "nein"),
        ("L", "EF", "Grundkurs", 2, 3.0, 16, "nein"), ("L", "Q1", "Grundkurs", 1, 3.0, 14, "eigener Kurs mit Externen"), ("L", "Q2", "Grundkurs", 1, 3.0, 13, "nein"),
        ("KU", "EF", "Grundkurs", 3, 3.0, 24, "nein"), ("KU", "Q1", "Grundkurs", 3, 3.0, 22, "nein"), ("KU", "Q2", "Grundkurs", 2, 3.0, 21, "nein"),
        ("MU", "EF", "Grundkurs", 2, 3.0, 22, "nein"), ("MU", "Q1", "Grundkurs", 2, 3.0, 20, "nein"), ("MU", "Q2", "Grundkurs", 1, 3.0, 19, "nein"),
        ("PL", "EF", "Grundkurs", 3, 3.0, 23, "nein"), ("PL", "Q1", "Grundkurs", 2, 3.0, 22, "nein"), ("PL", "Q2", "Grundkurs", 2, 3.0, 21, "nein"),
        ("ER", "EF", "Grundkurs", 2, 3.0, 22, "nein"), ("ER", "Q1", "Grundkurs", 2, 3.0, 20, "nein"), ("ER", "Q2", "Grundkurs", 1, 3.0, 19, "nein"),
        ("KR", "EF", "Grundkurs", 2, 3.0, 21, "nein"), ("KR", "Q1", "Grundkurs", 1, 3.0, 20, "nein"), ("KR", "Q2", "Grundkurs", 1, 3.0, 19, "nein"),
        ("SP", "EF", "Grundkurs", 5, 3.0, 25, "nein"), ("SP", "Q1", "Grundkurs", 5, 3.0, 24, "nein"), ("SP", "Q2", "Grundkurs", 5, 3.0, 23, "nein"),
        # Vertiefungskurse EF (D, E, M) & Projektkurse Q1 (BI, GE, IF)
        ("D", "EF", "Vertiefungskurs", 2, 2.0, 15, "nein"), ("E", "EF", "Vertiefungskurs", 2, 2.0, 15, "nein"), ("M", "EF", "Vertiefungskurs", 2, 2.0, 16, "nein"),
        ("BI", "Q1", "Projektkurs", 1, 2.0, 14, "nein"), ("GE", "Q1", "Projektkurs", 1, 2.0, 14, "nein"), ("IF", "Q1", "Projektkurs", 1, 2.0, 13, "nein"),
    ]

    def generate_s2_groups(plan_id: str, zeilenart: str) -> list:
        groups = []
        short_map = {"Leistungskurs": "LK", "Grundkurs": "GK", "Vertiefungskurs": "VK", "Projektkurs": "PJK"}
        for krz, jg, kart, anz, ws, sus, koop in s2_template:
            short = short_map[kart]
            for k in range(1, anz + 1):
                groups.append({
                    "lerngruppe_id": next_lg_id(), "plan_id": plan_id, "aufgabe_id": f"A_U_{krz}_S2",
                    "jahrgang": jg, "bezeichnung": f"{jg} {short}{k}" + (" (Koop)" if koop != "nein" else ""),
                    "kursart": kart, "wochenstunden": ws, "schuelerzahl": sus,
                    "gilt_in": "beide", "kooperation": koop,
                    "kooperationsschule": "Partnerschule Ost" if koop != "nein" else None,
                    "schiene": f"{jg}-B{k}", "vorgaenger_id": None,
                    "zeilenart": zeilenart,
                    "svws_lerngruppe_id": f"SVWS_{plan_id}_{krz}_{jg}_{short}{k}" if zeilenart == "importiert" else None,
                    **meta("SVWS-Extraktor" if zeilenart == "importiert" else "Schulleitung"),
                })
        return groups

    lg_26 = generate_s1_groups("2026/27-1", jg_2627, "importiert", full_year_pair=False) + generate_s2_groups("2026/27-1", "importiert")
    # Planungs-Jahrespaar 2027/28: alle geplanten Gruppen hängen einmalig an 2027/28-1 mit gilt_in!
    lg_27_pair = generate_s1_groups("2027/28-1", jg_2728, "geplant", full_year_pair=True) + generate_s2_groups("2027/28-1", "geplant")

    # Vorjahresbezug (vorgaenger_id) zwischen 2026/27-1 und 2027/28-1 setzen (aufrückende Klassen 5->6..9->10 sowie Q1->Q2 Kurse!)
    lg26_lookup_kl = {
        (g["aufgabe_id"], g["bezeichnung"]): g["lerngruppe_id"]
        for g in lg_26 if g["kursart"] == "Klassenverband"
    }
    lg26_lookup_q1 = {
        (g["aufgabe_id"], g["kursart"], g["bezeichnung"].replace("Q1 ", "")): g["lerngruppe_id"]
        for g in lg_26 if g["jahrgang"] == "Q1"
    }
    for g in lg_27_pair:
        if g["kursart"] == "Klassenverband" and g["jahrgang"] in ("6", "7", "8", "9", "10"):
            prev_jg = str(int(g["jahrgang"]) - 1)
            prev_bez = prev_jg + g["bezeichnung"][len(g["jahrgang"]):]
            g["vorgaenger_id"] = lg26_lookup_kl.get((g["aufgabe_id"], prev_bez))
        elif g["jahrgang"] == "Q2" and g["kursart"] in ("Leistungskurs", "Grundkurs"):
            suffix = g["bezeichnung"].replace("Q2 ", "")
            g["vorgaenger_id"] = lg26_lookup_q1.get((g["aufgabe_id"], g["kursart"], suffix))

    # Delta-Variante 2027/28-1-V1: keine kopierten Lerngruppen mehr; Änderungen liegen in variante_aenderung!
    lerngruppe.extend(lg_26 + lg_27_pair)

    # 7c. Unterrichts-Bedarf je Halbjahr exakt aus den Lerngruppen (nach gilt_in, exkl. Partnerschul-Koop!)
    bedarf_plans = [
        ("2026/27-1", [g for g in lg_26 if g["gilt_in"] in ("beide", "nur 1. HJ")], "importiert"),
        ("2027/28-1", [g for g in lg_27_pair if g["gilt_in"] in ("beide", "nur 1. HJ")], "geplant"),
        ("2027/28-2", [g for g in lg_27_pair if g["gilt_in"] in ("beide", "nur 2. HJ")], "geplant"),
    ]
    for p_id, lgs, z_art_b in bedarf_plans:
        by_aufg = defaultdict(float)
        cnt_aufg = Counter()
        for lg in lgs:
            if lg["kooperation"] == "Kurs an Partnerschule":
                continue
            by_aufg[lg["aufgabe_id"]] += lg["wochenstunden"]
            cnt_aufg[lg["aufgabe_id"]] += 1
        for aid, std in sorted(by_aufg.items()):
            bedarf.append({
                "aufgabe_id": aid, "plan_id": p_id, "soll_stunden": std,
                "soll_personen": None, "soll_vertretung": None,
                "anrechnung_vorgesehen": 0.0, "anrechnung_aus": None,
                "herkunft": "Stundentafel",
                "sicherheit": "feststehend" if p_id == "2026/27-1" else "berechnet",
                "berechnung": f"Summe aus {cnt_aufg[aid]} eigenen Lerngruppen ({std:.0f} Std.)",
                "zeilenart": z_art_b,
                **meta("SVWS-Extraktor" if z_art_b == "importiert" else "Schulleitung"),
            })

    # 7d. Zuteilung 2026/27-1 (Ist-Stand, zeilenart=importiert) – Unterrichts-einsatz wird als Sicht abgeleitet!
    load_26 = defaultdict(float)
    def remaining_soll(pid: str) -> float:
        return teacher_meta[pid]["avail26"] - anr_by_person[pid] - load_26[pid]

    # Chemie 2026/27-1 gezielt setzen (Sek I: 16 Klassen = 32 Std.; Sek II: 22 Std. -> 54 Std., davon 4 fachfremd bei YIL!)
    ch_s1_26 = [g for g in lg_26 if g["aufgabe_id"] == "A_U_CH_S1"]
    ch_s2_26 = [g for g in lg_26 if g["aufgabe_id"] == "A_U_CH_S2"]
    assert sum(g["wochenstunden"] for g in ch_s1_26) == 32.0
    assert sum(g["wochenstunden"] for g in ch_s2_26) == 22.0

    # Sek II: HOF kriegt beide LK (10) + 2 GK (6) = 16; DEM kriegt 2 GK (6)
    ch_s2_lks = [g for g in ch_s2_26 if g["kursart"] == "Leistungskurs"]
    ch_s2_gks = [g for g in ch_s2_26 if g["kursart"] == "Grundkurs"]
    for g in ch_s2_lks + ch_s2_gks[:2]:
        zuteilung.append({"lerngruppe_id": g["lerngruppe_id"], "person_id": "P_001", "ebene": "Entscheidung der Schulleitung",
                          "gilt_ab": "2026-08-01", "gilt_bis": "2027-01-31",
                          "wochenstunden": g["wochenstunden"], "deputat_stunden": g["wochenstunden"], "doppelbesetzung": False,
                          "zeilenart": "importiert", **meta("SVWS-Extraktor")})
        load_26["P_001"] += g["wochenstunden"]
    for g in ch_s2_gks[2:]:
        zuteilung.append({"lerngruppe_id": g["lerngruppe_id"], "person_id": "P_002", "ebene": "Entscheidung der Schulleitung",
                          "gilt_ab": "2026-08-01", "gilt_bis": "2027-01-31",
                          "wochenstunden": g["wochenstunden"], "deputat_stunden": g["wochenstunden"], "doppelbesetzung": False,
                          "zeilenart": "importiert", **meta("SVWS-Extraktor")})
        load_26["P_002"] += g["wochenstunden"]

    # Sek I (16 Klassen à 2 Std. = 32): DEM 7 Klassen (14), NOW 7 Klassen (14), YIL 2 Klassen (4, fachfremd!)
    for idx, g in enumerate(ch_s1_26):
        pid = "P_002" if idx < 7 else ("P_003" if idx < 14 else "P_004")
        zuteilung.append({"lerngruppe_id": g["lerngruppe_id"], "person_id": pid, "ebene": "Entscheidung der Schulleitung",
                          "gilt_ab": "2026-08-01", "gilt_bis": "2027-01-31",
                          "wochenstunden": g["wochenstunden"], "deputat_stunden": g["wochenstunden"], "doppelbesetzung": False,
                          "zeilenart": "importiert", **meta("SVWS-Extraktor")})
        load_26[pid] += g["wochenstunden"]

    # Alle übrigen Lerngruppen 2026/27-1 zuweisen (bevorzugt mit Lehrbefähigung & freier Kapazität)
    assigned_26_ids = {z["lerngruppe_id"] for z in zuteilung}
    for g in lg_26:
        if g["lerngruppe_id"] in assigned_26_ids or g["kooperation"] == "Kurs an Partnerschule":
            continue
        f_krz = g["aufgabe_id"].split("_")[2]
        cands = [
            pid for pid, tm in teacher_meta.items()
            if f_krz in (tm["f1"], tm["f2"]) and tm["avail26"] > 0 and pid != "P_007"
        ]
        if f_krz == "IF" and g["aufgabe_id"].endswith("_S1") and "P_051" not in cands:
            cands.append("P_051")
        cands.sort(key=lambda p: remaining_soll(p), reverse=True)
        chosen = cands[0] if cands else "P_010"
        zuteilung.append({
            "lerngruppe_id": g["lerngruppe_id"], "person_id": chosen,
            "ebene": "Entscheidung der Schulleitung",
            "gilt_ab": "2026-08-01", "gilt_bis": "2027-01-31",
            "wochenstunden": g["wochenstunden"], "deputat_stunden": g["wochenstunden"],
            "doppelbesetzung": False, "zeilenart": "importiert", **meta("SVWS-Extraktor"),
        })
        load_26[chosen] += g["wochenstunden"]

    # 1 Teamunterricht-Doppelbesetzung (Gemeinsames Lernen Klasse 5a Mathematik, 2 Std. durch P_060)
    m_5a = next(g for g in lg_26 if g["aufgabe_id"] == "A_U_M_S1" and g["bezeichnung"] == "5a")
    zuteilung.append({
        "lerngruppe_id": m_5a["lerngruppe_id"], "person_id": "P_060",
        "ebene": "Entscheidung der Schulleitung",
        "gilt_ab": "2026-08-01", "gilt_bis": "2027-01-31",
        "wochenstunden": 2.0, "deputat_stunden": 2.0,
        "doppelbesetzung": True, "zeilenart": "importiert", **meta("SVWS-Extraktor"),
    })

    # Hinweis: einsatz für art='Unterricht' wird im Modell als berechnete Sicht (v_einsatz_unterricht)
    # aus zuteilung (Überlagerung Entscheidung > Vorbelegung > Vorschlag) abgeleitet.

    # 7e. Planstand 2027/28-1/-2: Demonstration der 3 UV-Ebenen (Überlagerung), Halbjahreswechsel & Delta-Variante
    # fachschaftsstatus passt exakt zu den vollständig eingereichten Zuteilungszeilen!
    for krz, _, _, _, _ in faecher_spec:
        if krz in ("CH", "M"):
            st = "vorschlag_eingereicht"
        elif krz in ("D", "E", "BI", "PH", "SP", "GE"):
            st = "vorlage_ausgegeben"
        else:
            st = "offen"
        fachschaftsstatus.append({
            "plan_id": "2027/28-1", "fach_id": f"F_{krz}", "status": st,
            "eingereicht_am": "2027-04-20" if st == "vorschlag_eingereicht" else None,
            "quelle_formular": f"UV-2027-28_{krz}_Ruecklauf.xlsx" if st == "vorschlag_eingereicht" else None,
            **meta("Schulleitung"),
        })

    # Optionaler Fachrahmen nur für Engpassfach Chemie (im Standard für alle anderen Fächer leer!)
    for pid, soll_ch in [("P_001", 18.0), ("P_002", 16.0), ("P_003", 14.0)]:
        fachrahmen.append({
            "person_id": pid, "plan_id": "2027/28-1", "fach_id": "F_CH", "stufe": "alle",
            "stunden_soll": soll_ch, "toleranz_std": 1.0, **meta("Schulleitung"),
        })

    def zuteilung_zeitraum(gilt_in: str) -> tuple[str, str]:
        if gilt_in == "nur 1. HJ":
            return ("2027-08-01", "2028-01-31")
        if gilt_in == "nur 2. HJ":
            return ("2028-02-01", "2028-07-31")
        return ("2027-08-01", "2028-07-31")

    # Chemie 2027/28 (17 Klassen Sek I = 34 Std., 6 Kurse Sek II = 22 Std., zusammen 56 Std.; P_007 kehrt aus Elternzeit zurück!)
    ch_s2_27 = [g for g in lg_27_pair if g["aufgabe_id"] == "A_U_CH_S2"]
    ch_s1_27 = [g for g in lg_27_pair if g["aufgabe_id"] == "A_U_CH_S1"]
    q2_lk = next(g for g in ch_s2_27 if g["jahrgang"] == "Q2" and g["kursart"] == "Leistungskurs")
    q1_lk = next(g for g in ch_s2_27 if g["jahrgang"] == "Q1" and g["kursart"] == "Leistungskurs")
    q1_gk = next(g for g in ch_s2_27 if g["jahrgang"] == "Q1" and g["kursart"] == "Grundkurs")
    q2_gk = next(g for g in ch_s2_27 if g["jahrgang"] == "Q2" and g["kursart"] == "Grundkurs")
    ef_gks = [g for g in ch_s2_27 if g["jahrgang"] == "EF"]

    # Vorbelegung SL: HOF führt Q2 LK weiter (Kontinuität, mit vorgaenger_id auf Q1 LK 2026/27!)
    zuteilung.append({
        "lerngruppe_id": q2_lk["lerngruppe_id"], "person_id": "P_001",
        "ebene": "Vorbelegung der Schulleitung",
        "gilt_ab": "2027-08-01", "gilt_bis": "2028-07-31",
        "wochenstunden": 5.0, "deputat_stunden": 5.0,
        "doppelbesetzung": False, "zeilenart": "geplant", **meta("Schulleitung"),
    })
    # Vorschlag Fachschaft Chemie (56 Std.: HOF 18, DEM 16, NOW 14, P_007 8 im 1. HJ;
    # zusätzlich realistischer Lehrkraftwechsel zum 1. Februar 2028 in ch_s1_27[4]: HOF -> P_007!)
    ch_27_plan = [
        (q2_lk, "P_001"), (q1_gk, "P_001"),
        (q1_lk, "P_002"), (q2_gk, "P_002"),
        (ef_gks[0], "P_003"), (ef_gks[1], "P_003"),
    ]
    for idx, g in enumerate(ch_s1_27):
        ch_27_plan.append((g, "P_001" if idx < 5 else ("P_002" if idx < 9 else ("P_003" if idx < 13 else "P_007"))))
    feb_switch_lg = ch_s1_27[4]
    for g, pid in ch_27_plan:
        if g["lerngruppe_id"] == feb_switch_lg["lerngruppe_id"]:
            # Unterjähriger Wechsel zum 1. Februar: 1. HJ P_001, 2. HJ P_007!
            zuteilung.append({
                "lerngruppe_id": g["lerngruppe_id"], "person_id": "P_001",
                "ebene": "Vorschlag der Fachschaft",
                "gilt_ab": "2027-08-01", "gilt_bis": "2028-01-31",
                "wochenstunden": g["wochenstunden"], "deputat_stunden": g["wochenstunden"],
                "doppelbesetzung": False, "zeilenart": "geplant", **meta("Formular-Import"),
            })
            zuteilung.append({
                "lerngruppe_id": g["lerngruppe_id"], "person_id": "P_007",
                "ebene": "Vorschlag der Fachschaft",
                "gilt_ab": "2028-02-01", "gilt_bis": "2028-07-31",
                "wochenstunden": g["wochenstunden"], "deputat_stunden": g["wochenstunden"],
                "doppelbesetzung": False, "zeilenart": "geplant", **meta("Formular-Import"),
            })
        else:
            gab, gbis = zuteilung_zeitraum(g["gilt_in"])
            zuteilung.append({
                "lerngruppe_id": g["lerngruppe_id"], "person_id": pid,
                "ebene": "Vorschlag der Fachschaft",
                "gilt_ab": gab, "gilt_bis": gbis,
                "wochenstunden": g["wochenstunden"], "deputat_stunden": g["wochenstunden"],
                "doppelbesetzung": False, "zeilenart": "geplant", **meta("Formular-Import"),
            })

    # Vollständiger Fachschaftsvorschlag Mathematik 2027/28 (alle Mathe-Lerngruppen besetzt!):
    # Bewusster Abgleichskonflikt: Fachschaft Mathe plant HOF (P_001) für Q1 LK (5 Std.) ein ->
    # Gesamtvorschlag HOF im 1. HJ = 18 + 5 = 23,0 Std. vs. echtes Soll 20,0 Std. (25,5 - 3,0 Erm. - 2,5 Anr.) = +3,0 Std.!
    ma_27_groups = [g for g in lg_27_pair if g["aufgabe_id"] in ("A_U_M_S1", "A_U_M_S2") and g["kooperation"] != "Kurs an Partnerschule"]
    ma_q1_lk_27 = next(g for g in ma_27_groups if g["aufgabe_id"] == "A_U_M_S2" and g["jahrgang"] == "Q1" and g["kursart"] == "Leistungskurs")
    ma_teachers = [
        pid for pid, tm in teacher_meta.items()
        if "M" in (tm["f1"], tm["f2"]) and pid != "P_001" and tm["avail26"] > 0
    ]
    ma_load_27 = defaultdict(float)
    for g in ma_27_groups:
        gab, gbis = zuteilung_zeitraum(g["gilt_in"])
        if g["lerngruppe_id"] == ma_q1_lk_27["lerngruppe_id"]:
            chosen_m = "P_001"
        else:
            # Verteile gleichmäßig auf qualifizierte Mathematiklehrkräfte nach freiem Restumfang
            ma_teachers.sort(key=lambda p: (teacher_meta[p]["avail26"] - anr_by_person[p]) - ma_load_27[p], reverse=True)
            chosen_m = ma_teachers[0]
            ma_load_27[chosen_m] += g["wochenstunden"]
        zuteilung.append({
            "lerngruppe_id": g["lerngruppe_id"], "person_id": chosen_m,
            "ebene": "Vorschlag der Fachschaft",
            "gilt_ab": gab, "gilt_bis": gbis,
            "wochenstunden": g["wochenstunden"], "deputat_stunden": g["wochenstunden"],
            "doppelbesetzung": False, "zeilenart": "geplant", **meta("Formular-Import"),
        })

    # Qualifizierte Mathematiklehrkraft mit größtem freien Puffer für die Konfliktlösung in Variante V1 bestimmen
    ma_teachers.sort(key=lambda p: (teacher_meta[p]["avail26"] - anr_by_person[p]) - ma_load_27[p], reverse=True)
    v1_mathe_target = ma_teachers[0]

    # Delta-Variante 2027/28-1-V1: löst den HOF-Konflikt sauber über eine qualifizierte Mathematiklehrkraft
    # (überlagert nur die betroffene Zuteilung als Änderungsliste statt Lerngruppen zu kopieren!)
    variante_aenderung = [
        {
            "aenderung_id": "VA_0001",
            "variante_plan_id": "2027/28-1-V1",
            "ziel_tabelle": "zuteilung",
            "ziel_id": ma_q1_lk_27["lerngruppe_id"],
            "aktion": "set",
            "payload_json": json.dumps({
                "lerngruppe_id": ma_q1_lk_27["lerngruppe_id"],
                "person_id": v1_mathe_target,
                "ersetzt_person_id": "P_001",
                "ebene": "Entscheidung der Schulleitung",
                "gilt_ab": "2027-08-01",
                "gilt_bis": "2028-07-31",
                "wochenstunden": 5.0,
                "deputat_stunden": 5.0,
                "doppelbesetzung": False,
                "begruendung": "Entlastung HOF von 23,0 auf 18,0 Std. (Soll 20,0 Std.) durch qualifizierte Mathematiklehrkraft",
            }, ensure_ascii=False),
            "erstellt_am": STAND,
            **meta("Schulleitung"),
        }
    ]

    # ------------------------------------------------------------------
    # 8. Freiwillige Wünsche (Klasse 2) & Gemeinsame Vereinbarungen (Klasse 3)
    # ------------------------------------------------------------------
    wunsch = [
        {"wunsch_id": "W_001", "person_id": "P_001", "fach_id": None, "aufgabe_id": None, "lerngruppe_id": q2_lk["lerngruppe_id"], "qualifikation_id": None,
         "richtung": "weiterführen", "stufe": "Sek II", "jahrgang": "Q2", "stunden_von": 16.0, "stunden_bis": 20.0, "ab_halbjahr": "2027/28-1",
         "text": "Laufenden LK in die Q2 weiterführen", "erfasst_am": "2027-02-18", "verfaellt_am": "2028-02-18",
         "sichtbar_fuer": "auch die eigene Fachschaft", **meta("Selbstauskunft")},
        {"wunsch_id": "W_002", "person_id": "P_001", "fach_id": None, "aufgabe_id": "A_GVP_SAM_CH", "lerngruppe_id": None, "qualifikation_id": None,
         "richtung": "abgeben", "stufe": None, "jahrgang": None, "stunden_von": None, "stunden_bis": None, "ab_halbjahr": "2027/28-1",
         "text": "Übergabe der Sammlungsleitung vor Ruhestand", "erfasst_am": "2027-02-18", "verfaellt_am": "2029-02-18",
         "sichtbar_fuer": "nur Schulleitung", **meta("Selbstauskunft")},
        {"wunsch_id": "W_003", "person_id": "P_002", "fach_id": "F_CH", "aufgabe_id": None, "lerngruppe_id": None, "qualifikation_id": None,
         "richtung": "übernehmen", "stufe": "Sek II", "jahrgang": "Q1", "stunden_von": 14.0, "stunden_bis": 18.0, "ab_halbjahr": "2027/28-1",
         "text": "Gerne erstmals einen Leistungskurs Chemie", "erfasst_am": "2027-02-20", "verfaellt_am": "2028-02-20",
         "sichtbar_fuer": "auch die eigene Fachschaft", **meta("Selbstauskunft")},
        {"wunsch_id": "W_004", "person_id": "P_003", "fach_id": "F_CH", "aufgabe_id": None, "lerngruppe_id": None, "qualifikation_id": None,
         "richtung": "übernehmen", "stufe": "Sek II", "jahrgang": "EF", "stunden_von": 12.0, "stunden_bis": 16.0, "ab_halbjahr": "2027/28-1",
         "text": "Einstieg in die Oberstufe Chemie", "erfasst_am": "2027-02-21", "verfaellt_am": "2028-02-21",
         "sichtbar_fuer": "auch die eigene Fachschaft", **meta("Selbstauskunft")},
        {"wunsch_id": "W_005", "person_id": "P_003", "fach_id": None, "aufgabe_id": "A_GVP_JUFO", "lerngruppe_id": None, "qualifikation_id": None,
         "richtung": "übernehmen", "stufe": None, "jahrgang": None, "stunden_von": None, "stunden_bis": None, "ab_halbjahr": "2027/28-1",
         "text": "Mitarbeit bei Jugend forscht", "erfasst_am": "2027-02-21", "verfaellt_am": "2029-02-21",
         "sichtbar_fuer": "nur Schulleitung", **meta("Selbstauskunft")},
        {"wunsch_id": "W_006", "person_id": "P_004", "fach_id": "F_CH", "aufgabe_id": None, "lerngruppe_id": None, "qualifikation_id": None,
         "richtung": "abgeben", "stufe": "Sek I", "jahrgang": None, "stunden_von": 0.0, "stunden_bis": 0.0, "ab_halbjahr": "2027/28-1",
         "text": "Fachfremden Chemie-Unterricht abgeben", "erfasst_am": "2027-02-22", "verfaellt_am": "2028-02-22",
         "sichtbar_fuer": "auch die eigene Fachschaft", **meta("Selbstauskunft")},
        {"wunsch_id": "W_007", "person_id": "P_004", "fach_id": None, "aufgabe_id": "A_GVP_JUFO", "lerngruppe_id": None, "qualifikation_id": None,
         "richtung": "übernehmen", "stufe": None, "jahrgang": None, "stunden_von": None, "stunden_bis": None, "ab_halbjahr": "2027/28-1",
         "text": "Unterstützung physikalischer Projektgruppen", "erfasst_am": "2027-02-22", "verfaellt_am": "2029-02-22",
         "sichtbar_fuer": "auch Aufgabenplanung", **meta("Selbstauskunft")},
        {"wunsch_id": "W_008", "person_id": "P_055", "fach_id": None, "aufgabe_id": "A_GVP_STUFE710_NN", "lerngruppe_id": None, "qualifikation_id": None,
         "richtung": "übernehmen", "stufe": None, "jahrgang": None, "stunden_von": None, "stunden_bis": None, "ab_halbjahr": "2027/28-1",
         "text": "Interesse an operativer Mitarbeit in der Mittelstufe", "erfasst_am": "2027-02-24", "verfaellt_am": "2029-02-24",
         "sichtbar_fuer": "nur Schulleitung", **meta("Selbstauskunft")},
        {"wunsch_id": "W_009", "person_id": "P_002", "fach_id": None, "aufgabe_id": None, "lerngruppe_id": None, "qualifikation_id": "Q_GEFAHR",
         "richtung": "fortbilden", "stufe": None, "jahrgang": None, "stunden_von": None, "stunden_bis": None, "ab_halbjahr": "2027/28-1",
         "text": "Fortbildung Fachkunde Gefahrstoffe prüfen", "erfasst_am": "2027-02-25", "verfaellt_am": "2029-02-25",
         "sichtbar_fuer": "nur Schulleitung", **meta("Selbstauskunft")},
    ]

    vereinbarung = [
        {"vereinbarung_id": "V_001", "person_id": "P_003", "aufgabe_id": "A_GVP_JUFO",
         "ziel": "Betreuung einer eigenen Projektgruppe 2027/28, Organisation gemeinsam mit HOF",
         "unterstuetzung": "Einarbeitung im Tandem", "termin": "2028-02-15", "status": "offen",
         "gespraech_am": "2027-01-12", "von_beiden_bestaetigt": True, "ruecksprache_bis": None, **meta("Gespräch")},
        {"vereinbarung_id": "V_002", "person_id": "P_007", "aufgabe_id": "A_U_CH_S1",
         "ziel": "Behutsamer Wiedereinstieg nach Elternzeit ohne zusätzliche Sonderaufgaben im ersten Jahr",
         "unterstuetzung": "Entlastung", "termin": "2028-06-01", "status": "offen",
         "gespraech_am": "2027-03-04", "von_beiden_bestaetigt": True, "ruecksprache_bis": "2028-07-31", **meta("Gespräch")},
        {"vereinbarung_id": "V_003", "person_id": "P_002", "aufgabe_id": "A_GVP_SAM_CH",
         "ziel": "Schrittweise Übernahme der Sammlungsleitung Chemie ab 2027/28",
         "unterstuetzung": "Einarbeitung im Tandem", "termin": "2027-09-15", "status": "offen",
         "gespraech_am": "2027-02-28", "von_beiden_bestaetigt": True, "ruecksprache_bis": None, **meta("Gespräch")},
    ]

    return {
        "meta": {
            "schule": "Muster-Gymnasium Weststadt (synthetisch, fiktive Schulnummer 999001)",
            "zweck": "Belastungsprobe, Lückenprobe und Vorführung zu Fachwerk (Roadmap B4)",
            "seed": SEED,
            "stand": STAND,
            "hinweis": "Alle Personen, Zahlen und Aufgaben sind frei erfunden und bilden keine reale Schule ab.",
        },
        "planstand": planstand,
        "prognoseszenario": prognoseszenario,
        "eingangsprognose": eingangsprognose,
        "uebergangsannahme": uebergangsannahme,
        "fach": fach,
        "person": person,
        "kapazitaet": kapazitaet,
        "qualifikation": qualifikation,
        "person_qualifikation": person_qualifikation,
        "schulprogrammziel": schulprogrammziel,
        "aufgabe": aufgabe,
        "voraussetzung": voraussetzung,
        "bedarf": bedarf,
        "stundentafel": stundentafel,
        "jahrgangsgeruest": jahrgangsgeruest,
        "einsatz": einsatz,
        "wunsch": wunsch,
        "vereinbarung": vereinbarung,
        "lerngruppe": lerngruppe,
        "fachrahmen": fachrahmen,
        "fachschaftsstatus": fachschaftsstatus,
        "zuteilung": zuteilung,
        "besetzungsvorgang": besetzungsvorgang,
        "variante_aenderung": variante_aenderung,
    }


PK_DEFS = {
    "planstand": ("plan_id",),
    "prognoseszenario": ("szenario_id",),
    "eingangsprognose": ("szenario_id", "schuljahr"),
    "uebergangsannahme": ("szenario_id", "ziel_jahrgang"),
    "fach": ("fach_id",),
    "person": ("person_id",),
    "kapazitaet": ("person_id", "plan_id", "gilt_ab"),
    "qualifikation": ("qualifikation_id",),
    "person_qualifikation": ("person_id", "qualifikation_id"),
    "schulprogrammziel": ("ziel_id",),
    "aufgabe": ("aufgabe_id",),
    "voraussetzung": ("aufgabe_id", "qualifikation_id"),
    "bedarf": ("aufgabe_id", "plan_id"),
    "stundentafel": ("aufgabe_id", "jahrgang", "gueltig_ab"),
    "jahrgangsgeruest": ("plan_id", "jahrgang"),
    "einsatz": ("einsatz_id",),
    "wunsch": ("wunsch_id",),
    "vereinbarung": ("vereinbarung_id",),
    "lerngruppe": ("lerngruppe_id",),
    "fachrahmen": ("person_id", "plan_id", "fach_id", "stufe"),
    "fachschaftsstatus": ("plan_id", "fach_id"),
    "zuteilung": ("lerngruppe_id", "person_id", "ebene", "gilt_ab"),
    "besetzungsvorgang": ("vorgang_id",),
    "variante_aenderung": ("aenderung_id",),
}


def validate_and_report(data: dict) -> dict:
    """Generische Prüfung: PKs, FKs, Selbstbezüge, Wertebereiche, Konsistenz, Summen- und Lückenproben."""
    expected_tables = list(PK_DEFS.keys())
    assert set(expected_tables).issubset(data.keys()), "Fehlende Tabellen!"

    # 1. Primärschlüssel-Eindeutigkeit über alle Tabellen
    for tname, pk_cols in PK_DEFS.items():
        seen = set()
        for row in data[tname]:
            key = tuple(row[c] for c in pk_cols)
            assert None not in key, f"NULL im PK von {tname}: {key}"
            assert key not in seen, f"Doppelter PK in {tname}: {key}"
            seen.add(key)

    # Fachliche Eindeutigkeit in einsatz: (person_id, aufgabe_id, plan_id, rolle, detail) mit detail NOT NULL
    seen_e_biz = set()
    for e in data["einsatz"]:
        assert e["detail"] is not None, f"einsatz.detail darf nicht NULL sein: {e['einsatz_id']}"
        bkey = (e["person_id"], e["aufgabe_id"], e["plan_id"], e["rolle"], e["detail"])
        assert bkey not in seen_e_biz, f"Fachliche Kollision in einsatz: {bkey}"
        seen_e_biz.add(bkey)

    # 2. Fremdschlüssel inkl. aller 4 Selbstbezüge
    plan_by_id = {r["plan_id"]: r for r in data["planstand"]}
    plan_ids = set(plan_by_id.keys())
    sz_ids = {r["szenario_id"] for r in data["prognoseszenario"]}
    fach_ids = {r["fach_id"] for r in data["fach"]}
    person_ids = {r["person_id"] for r in data["person"]}
    qual_ids = {r["qualifikation_id"] for r in data["qualifikation"]}
    aufg_by_id = {r["aufgabe_id"]: r for r in data["aufgabe"]}
    ziel_ids = {r["ziel_id"] for r in data["schulprogrammziel"]}
    lg_by_id = {r["lerngruppe_id"]: r for r in data["lerngruppe"]}

    for p in data["planstand"]:
        assert p["art"] in {"gültig", "Planung", "Variante", "abgeschlossen"}
        if p["art"] == "Variante":
            assert p["basis_plan_id"] in plan_ids and plan_by_id[p["basis_plan_id"]]["art"] == "Planung", (
                f"Variante {p['plan_id']} darf nur von Planung abgeleitet sein!"
            )
        if p["basis_plan_id"]:
            assert p["basis_plan_id"] in plan_ids and p["basis_plan_id"] != p["plan_id"]
        if p["partner_plan_id"]:
            assert p["partner_plan_id"] in plan_ids and p["partner_plan_id"] != p["plan_id"]
    for r in data["eingangsprognose"]:
        assert r["szenario_id"] in sz_ids
    for r in data["uebergangsannahme"]:
        assert r["szenario_id"] in sz_ids
    for r in data["kapazitaet"]:
        assert r["person_id"] in person_ids and r["plan_id"] in plan_ids
        assert r["zeilenart"] in {"importiert", "geplant"}
    for r in data["person_qualifikation"]:
        assert r["person_id"] in person_ids and r["qualifikation_id"] in qual_ids

    valid_funktionsart = {
        None, "Schulleitungsmitglied", "Funktionsstelle mit genehmigtem Aufgabenkatalog",
        "Beförderungsamt", "dauerhaft übertragen", "schriftlich bestellt", "Wahlamt", "extern/Träger",
    }
    valid_gvp_bereich = {
        None, "1.1 Schulleitung", "1.2 Fachbereichskoordination", "1.3 Stufenkoordination",
        "1.4 Büchereien/Sammlungen", "1.5 Fächerübergreifende Schwerpunkte",
        "2 Schulspezifische Schwerpunkte", "Weitere: Gremien und Wahlämter",
    }
    for r in data["aufgabe"]:
        assert r["funktionsart"] in valid_funktionsart, f"Ungültige funktionsart: {r['funktionsart']}"
        assert r["gvp_bereich"] in valid_gvp_bereich, f"Ungültiger gvp_bereich: {r['gvp_bereich']}"
        if r["art"] != "Unterricht":
            assert isinstance(r["gvp_sortierung"], int), f"Fehlende gvp_sortierung bei {r['aufgabe_id']}"
        if r["fach_id"]:
            assert r["fach_id"] in fach_ids
        if r["ziel_id"]:
            assert r["ziel_id"] in ziel_ids
        if r["uebergeordnete_aufgabe_id"]:
            assert r["uebergeordnete_aufgabe_id"] in aufg_by_id and r["uebergeordnete_aufgabe_id"] != r["aufgabe_id"]
    for r in data["voraussetzung"]:
        assert r["aufgabe_id"] in aufg_by_id and r["qualifikation_id"] in qual_ids
    for r in data["stundentafel"]:
        assert r["aufgabe_id"] in aufg_by_id
        assert r["halbjahre"] in {"beide", "nur das erste", "nur das zweite"}, f"Ungültig: {r['halbjahre']}"
    for r in data["bedarf"]:
        assert r["aufgabe_id"] in aufg_by_id and r["plan_id"] in plan_ids
        assert r["zeilenart"] in {"importiert", "geplant"}
        assert "besetzungsstatus" not in r, "Redundantes bedarf.besetzungsstatus soll nicht gespeichert werden!"
    for r in data["besetzungsvorgang"]:
        assert r["aufgabe_id"] in aufg_by_id and r["plan_id"] in plan_ids
        assert r["status"] in {"in_ausschreibung", "uebergabe_laeuft"}
    for r in data["variante_aenderung"]:
        assert r["variante_plan_id"] in plan_ids and plan_by_id[r["variante_plan_id"]]["art"] == "Variante"
        assert r["aktion"] in {"set", "insert", "delete"}
    for r in data["einsatz"]:
        assert r["person_id"] in person_ids and r["aufgabe_id"] in aufg_by_id and r["plan_id"] in plan_ids
        assert r["zeilenart"] in {"importiert", "geplant"}
        # Keine vor Planstart bereits abgelaufenen Einsätze!
        p_ref = plan_by_id[r["plan_id"]]
        if r["endet_am"]:
            assert r["endet_am"] >= p_ref["gilt_ab"], (
                f"Abgelaufener Einsatz {r['einsatz_id']} ({r['aufgabe_id']}): endet_am {r['endet_am']} < {p_ref['gilt_ab']}"
            )
        # Keine doppelte Speicherung von Unterrichtseinsätzen (diese werden als Sicht aus zuteilung abgeleitet)
        assert aufg_by_id[r["aufgabe_id"]]["art"] != "Unterricht"
        # Im gültigen Plan dürfen Werkzeug-Aufgaben nie als 'importiert' markiert sein!
        if r["plan_id"] == "2026/27-1" and aufg_by_id[r["aufgabe_id"]]["fuehrende_quelle"] == "Werkzeug":
            assert r["zeilenart"] == "geplant", f"Werkzeug-Aufgabe fälschlich importiert: {r['aufgabe_id']}"
    for r in data["lerngruppe"]:
        assert r["plan_id"] in plan_ids and r["aufgabe_id"] in aufg_by_id
        assert r["gilt_in"] in {"beide", "nur 1. HJ", "nur 2. HJ"}
        assert r["zeilenart"] in {"importiert", "geplant"}
        assert "basis_lerngruppe_id" not in r
        if r["vorgaenger_id"]:
            assert r["vorgaenger_id"] in lg_by_id and r["vorgaenger_id"] != r["lerngruppe_id"]
    for r in data["zuteilung"]:
        assert r["lerngruppe_id"] in lg_by_id and r["person_id"] in person_ids
        assert r["ebene"] in {"Vorbelegung der Schulleitung", "Vorschlag der Fachschaft", "Entscheidung der Schulleitung"}
        assert r["zeilenart"] in {"importiert", "geplant"}
        assert r["gilt_ab"] and r["gilt_bis"] and r["gilt_ab"] <= r["gilt_bis"]
    for r in data["fachrahmen"]:
        assert r["person_id"] in person_ids and r["plan_id"] in plan_ids and r["fach_id"] in fach_ids
    for r in data["fachschaftsstatus"]:
        assert r["plan_id"] in plan_ids and r["fach_id"] in fach_ids
        assert r["status"] in {"offen", "vorlage_ausgegeben", "vorschlag_eingereicht", "entschieden"}
    for r in data["wunsch"]:
        assert r["person_id"] in person_ids
        targets = sum(bool(r[k]) for k in ("fach_id", "aufgabe_id", "lerngruppe_id", "qualifikation_id"))
        assert targets == 1, f"Wunsch {r['wunsch_id']} hat {targets} Ziele"
        if r["lerngruppe_id"]:
            assert r["lerngruppe_id"] in lg_by_id
    for r in data["vereinbarung"]:
        assert r["person_id"] in person_ids and r["aufgabe_id"] in aufg_by_id

    # 3. Nicht-zirkuläre Status-gegen-Daten-Prüfungen
    # 3a. Abgeleiteter Grundstatus gegen tatsächliche einsatz-Köpfe & Anrechnungen <= vorgesehen
    e_by_ap = defaultdict(list)
    for e in data["einsatz"]:
        e_by_ap[(e["aufgabe_id"], e["plan_id"])].append(e)
    nn_tasks_26 = []
    for b in data["bedarf"]:
        if aufg_by_id[b["aufgabe_id"]]["art"] == "Unterricht":
            continue
        es = e_by_ap[(b["aufgabe_id"], b["plan_id"])]
        vergebene_anr = sum(e["anrechnungsstunden"] for e in es)
        assert vergebene_anr <= (b["anrechnung_vorgesehen"] or 0.0) + 1e-6, (
            f"Anrechnung über vorgesehen bei {b['aufgabe_id']} ({b['plan_id']}): {vergebene_anr} > {b['anrechnung_vorgesehen']}"
        )
        if b["plan_id"] == "2026/27-1" and len(es) == 0 and (b["soll_personen"] or 0) > 0:
            nn_tasks_26.append(b["aufgabe_id"])

    # 3b. fachschaftsstatus gegen vollständige zuteilung-Abdeckung in 2027/28-1
    lg27_by_fach = defaultdict(set)
    for g in data["lerngruppe"]:
        if g["plan_id"] == "2027/28-1" and g["kooperation"] != "Kurs an Partnerschule":
            lg27_by_fach[aufg_by_id[g["aufgabe_id"]]["fach_id"]].add(g["lerngruppe_id"])
    vorschlag_lg_by_fach = defaultdict(set)
    entscheid_lg_by_fach = defaultdict(set)
    for z in data["zuteilung"]:
        g = lg_by_id[z["lerngruppe_id"]]
        if g["plan_id"] != "2027/28-1":
            continue
        fid = aufg_by_id[g["aufgabe_id"]]["fach_id"]
        if z["ebene"] == "Vorschlag der Fachschaft":
            vorschlag_lg_by_fach[fid].add(g["lerngruppe_id"])
        elif z["ebene"] == "Entscheidung der Schulleitung":
            entscheid_lg_by_fach[fid].add(g["lerngruppe_id"])
    for fs in data["fachschaftsstatus"]:
        fid = fs["fach_id"]
        if fs["status"] == "vorschlag_eingereicht":
            assert vorschlag_lg_by_fach[fid] == lg27_by_fach[fid], (
                f"Unvollständiger Fachschaftsvorschlag für {fid}: {len(vorschlag_lg_by_fach[fid])}/{len(lg27_by_fach[fid])}"
            )
        elif fs["status"] == "entschieden":
            assert entscheid_lg_by_fach[fid] == lg27_by_fach[fid]

    # 4. Summen-, Kontingent-, Bilanz- und Abdeckungsproben
    z_sum = sum(
        z["deputat_stunden"] for z in data["zuteilung"]
        if lg_by_id[z["lerngruppe_id"]]["plan_id"] == "2026/27-1" and z["ebene"] == "Entscheidung der Schulleitung"
    )
    kap26 = {r["person_id"]: r for r in data["kapazitaet"] if r["plan_id"] == "2026/27-1" and r["einheit"] == "Unterrichtsstunden"}
    anr26 = defaultdict(float)
    for e in data["einsatz"]:
        if e["plan_id"] == "2026/27-1":
            anr26[e["person_id"]] += e["anrechnungsstunden"]
    unt26 = defaultdict(float)
    for z in data["zuteilung"]:
        if lg_by_id[z["lerngruppe_id"]]["plan_id"] == "2026/27-1" and z["ebene"] == "Entscheidung der Schulleitung":
            unt26[z["person_id"]] += z["deputat_stunden"]
    for pid, k in kap26.items():
        verf = k["umfang_std"] - k["ermaessigung_std"] - k["abwesenheit_std"] - k["andere_schule_std"] - anr26[pid]
        if verf > 0:
            assert abs(unt26[pid] - verf) <= 5.0, f"Unplausible Einzelbilanz bei {pid}: Ist {unt26[pid]} vs. Soll {verf}"

    # Exaktes HOF-Soll nachrechnen (25.5 - 3.0 Ermäßigung - 2.5 Anrechnung = 20.0 Std.)
    hof_k = kap26["P_001"]
    hof_soll = hof_k["umfang_std"] - hof_k["ermaessigung_std"] - hof_k["abwesenheit_std"] - hof_k["andere_schule_std"] - anr26["P_001"]
    assert hof_soll == 20.0, f"Unerwartetes HOF-Soll: {hof_soll}"

    # Chemie-Bilanz 2026/27-1 aus Zuteilung (Sicht)
    p_quals = defaultdict(set)
    for pq in data["person_qualifikation"]:
        p_quals[pq["person_id"]].add(pq["qualifikation_id"])
    ch_soll = sum(b["soll_stunden"] for b in data["bedarf"] if b["plan_id"] == "2026/27-1" and b["aufgabe_id"] in ("A_U_CH_S1", "A_U_CH_S2"))
    ch_ff = 0.0
    for z in data["zuteilung"]:
        g = lg_by_id[z["lerngruppe_id"]]
        if g["plan_id"] == "2026/27-1" and g["aufgabe_id"] == "A_U_CH_S1" and z["ebene"] == "Entscheidung der Schulleitung":
            if "Q_LB_CH_S1" not in p_quals[z["person_id"]]:
                ch_ff += z["deputat_stunden"]
    assert ch_soll == 54.0 and ch_ff == 4.0

    # Anrechnungskontingent & Leitungszeit 2026/27-1 im Rahmen
    p26 = plan_by_id["2026/27-1"]
    anr_schule_26 = sum(e["anrechnungsstunden"] for e in data["einsatz"] if e["plan_id"] == "2026/27-1" and e["anrechnung_aus"] == "Anrechnungsstunden der Schule")
    anr_ltg_26 = sum(e["anrechnungsstunden"] for e in data["einsatz"] if e["plan_id"] == "2026/27-1" and e["anrechnung_aus"] == "Leitungszeit")
    assert anr_schule_26 <= p26["anrechnungskontingent_std"], f"Anrechnungskontingent überschritten: {anr_schule_26}"
    assert anr_ltg_26 <= p26["leitungszeit_std"], f"Leitungszeit überschritten: {anr_ltg_26}"

    # 5. Lücken-, Halbjahreswechsel- und Delta-Varianten-Proben
    used_ziele = {a["ziel_id"] for a in data["aufgabe"] if a["ziel_id"]}
    empty_ziele = [z["ziel_id"] for z in data["schulprogrammziel"] if z["ziel_id"] not in used_ziele]
    gefahr_holders = [pq["person_id"] for pq in data["person_qualifikation"] if pq["qualifikation_id"] == "Q_GEFAHR"]

    # HOF im 1. HJ vs. 2. HJ 2027/28 (inkl. Lehrkraftwechsel zum 01.02.2028!)
    hof_uv27_hj1 = sum(
        z["deputat_stunden"] for z in data["zuteilung"]
        if lg_by_id[z["lerngruppe_id"]]["plan_id"] == "2027/28-1"
        and z["ebene"] == "Vorschlag der Fachschaft"
        and z["person_id"] == "P_001"
        and z["gilt_ab"] <= "2028-01-31" and z["gilt_bis"] >= "2027-08-01"
    )
    hof_uv27_hj2 = sum(
        z["deputat_stunden"] for z in data["zuteilung"]
        if lg_by_id[z["lerngruppe_id"]]["plan_id"] == "2027/28-1"
        and z["ebene"] == "Vorschlag der Fachschaft"
        and z["person_id"] == "P_001"
        and z["gilt_ab"] <= "2028-07-31" and z["gilt_bis"] >= "2028-02-01"
    )
    # Delta-Variante V1 prüfen: Zielperson muss echte Mathe-Sek-II-Lehrbefähigung besitzen!
    v1_delta = json.loads(data["variante_aenderung"][0]["payload_json"])
    assert "Q_LB_M_S2" in p_quals[v1_delta["person_id"]], (
        f"Variante V1 weist Mathe-LK fachfremd zu: {v1_delta['person_id']}"
    )
    hof_v1_hj1 = hof_uv27_hj1 - v1_delta["deputat_stunden"]
    vorgaenger_count = sum(1 for g in data["lerngruppe"] if g["vorgaenger_id"])
    svws_gvp_count = sum(1 for a in data["aufgabe"] if a["art"] != "Unterricht" and a["fuehrende_quelle"] == "SVWS")
    platzhalter_count = sum(1 for p in data["person"] if p["ist_platzhalter"])

    assert len(nn_tasks_26) == 3
    assert empty_ziele == ["Z_NACHH"]
    assert gefahr_holders == ["P_001"]
    assert hof_uv27_hj1 == 23.0 and hof_uv27_hj2 == 21.0 and hof_v1_hj1 == 18.0
    assert vorgaenger_count > 100 and svws_gvp_count >= 5 and platzhalter_count == 1

    return {
        "tabellen": len(expected_tables),
        "planstaende": len(data["planstand"]),
        "lehrkraefte": sum(1 for p in data["person"] if p["personalgruppe"] == "Lehrkraft" and not p["ist_platzhalter"]),
        "platzhalter": platzhalter_count,
        "nichtlehrend": sum(1 for p in data["person"] if p["personalgruppe"] != "Lehrkraft"),
        "aufgaben_gesamt": len(data["aufgabe"]),
        "aufgaben_gvp": sum(1 for a in data["aufgabe"] if a["art"] != "Unterricht"),
        "aufgaben_gvp_svws": svws_gvp_count,
        "lerngruppen_2627": sum(1 for g in data["lerngruppe"] if g["plan_id"] == "2026/27-1"),
        "lerngruppen_2728_paar": sum(1 for g in data["lerngruppe"] if g["plan_id"] == "2027/28-1"),
        "lerngruppen_mit_vorgaenger": vorgaenger_count,
        "variante_aenderungen": len(data["variante_aenderung"]),
        "besetzungsvorgaenge": len(data["besetzungsvorgang"]),
        "unterrichtsstunden_2627": z_sum,
        "chemie_soll_2627": ch_soll,
        "chemie_fachfremd_2627": ch_ff,
        "offene_nn_aufgaben": nn_tasks_26,
        "schulprogramm_ohne_aufgabe": empty_ziele,
        "hof_soll_std": hof_soll,
        "uv27_konflikt_hof_hj1_std": hof_uv27_hj1,
        "uv27_konflikt_hof_hj2_std": hof_uv27_hj2,
        "variante_v1_hof_hj1_std": hof_v1_hj1,
        "variante_v1_mathe_ziel": v1_delta["person_id"],
    }


FK_DDL = {
    "planstand": [
        "FOREIGN KEY (basis_plan_id) REFERENCES planstand(plan_id)",
        "FOREIGN KEY (partner_plan_id) REFERENCES planstand(plan_id)",
    ],
    "eingangsprognose": ["FOREIGN KEY (szenario_id) REFERENCES prognoseszenario(szenario_id)"],
    "uebergangsannahme": ["FOREIGN KEY (szenario_id) REFERENCES prognoseszenario(szenario_id)"],
    "kapazitaet": [
        "FOREIGN KEY (person_id) REFERENCES person(person_id)",
        "FOREIGN KEY (plan_id) REFERENCES planstand(plan_id)",
    ],
    "qualifikation": ["FOREIGN KEY (fach_id) REFERENCES fach(fach_id)"],
    "person_qualifikation": [
        "FOREIGN KEY (person_id) REFERENCES person(person_id)",
        "FOREIGN KEY (qualifikation_id) REFERENCES qualifikation(qualifikation_id)",
    ],
    "aufgabe": [
        "FOREIGN KEY (fach_id) REFERENCES fach(fach_id)",
        "FOREIGN KEY (ziel_id) REFERENCES schulprogrammziel(ziel_id)",
        "FOREIGN KEY (uebergeordnete_aufgabe_id) REFERENCES aufgabe(aufgabe_id)",
    ],
    "voraussetzung": [
        "FOREIGN KEY (aufgabe_id) REFERENCES aufgabe(aufgabe_id)",
        "FOREIGN KEY (qualifikation_id) REFERENCES qualifikation(qualifikation_id)",
    ],
    "bedarf": [
        "FOREIGN KEY (aufgabe_id) REFERENCES aufgabe(aufgabe_id)",
        "FOREIGN KEY (plan_id) REFERENCES planstand(plan_id)",
    ],
    "stundentafel": ["FOREIGN KEY (aufgabe_id) REFERENCES aufgabe(aufgabe_id)"],
    "jahrgangsgeruest": ["FOREIGN KEY (plan_id) REFERENCES planstand(plan_id)"],
    "einsatz": [
        "UNIQUE (person_id, aufgabe_id, plan_id, rolle, detail)",
        "FOREIGN KEY (person_id) REFERENCES person(person_id)",
        "FOREIGN KEY (aufgabe_id) REFERENCES aufgabe(aufgabe_id)",
        "FOREIGN KEY (plan_id) REFERENCES planstand(plan_id)",
    ],
    "wunsch": [
        "FOREIGN KEY (person_id) REFERENCES person(person_id)",
        "FOREIGN KEY (fach_id) REFERENCES fach(fach_id)",
        "FOREIGN KEY (aufgabe_id) REFERENCES aufgabe(aufgabe_id)",
        "FOREIGN KEY (lerngruppe_id) REFERENCES lerngruppe(lerngruppe_id)",
        "FOREIGN KEY (qualifikation_id) REFERENCES qualifikation(qualifikation_id)",
    ],
    "vereinbarung": [
        "FOREIGN KEY (person_id) REFERENCES person(person_id)",
        "FOREIGN KEY (aufgabe_id) REFERENCES aufgabe(aufgabe_id)",
    ],
    "lerngruppe": [
        "FOREIGN KEY (plan_id) REFERENCES planstand(plan_id)",
        "FOREIGN KEY (aufgabe_id) REFERENCES aufgabe(aufgabe_id)",
        "FOREIGN KEY (vorgaenger_id) REFERENCES lerngruppe(lerngruppe_id)",
    ],
    "fachrahmen": [
        "FOREIGN KEY (person_id) REFERENCES person(person_id)",
        "FOREIGN KEY (plan_id) REFERENCES planstand(plan_id)",
        "FOREIGN KEY (fach_id) REFERENCES fach(fach_id)",
    ],
    "fachschaftsstatus": [
        "FOREIGN KEY (plan_id) REFERENCES planstand(plan_id)",
        "FOREIGN KEY (fach_id) REFERENCES fach(fach_id)",
    ],
    "zuteilung": [
        "FOREIGN KEY (lerngruppe_id) REFERENCES lerngruppe(lerngruppe_id)",
        "FOREIGN KEY (person_id) REFERENCES person(person_id)",
    ],
    "besetzungsvorgang": [
        "FOREIGN KEY (aufgabe_id) REFERENCES aufgabe(aufgabe_id)",
        "FOREIGN KEY (plan_id) REFERENCES planstand(plan_id)",
    ],
    "variante_aenderung": [
        "FOREIGN KEY (variante_plan_id) REFERENCES planstand(plan_id)",
    ],
}


def _infer_sql_type(rows: list[dict], col: str) -> str:
    for r in rows:
        val = r.get(col)
        if val is None:
            continue
        if isinstance(val, bool):
            return "INTEGER"
        if isinstance(val, int):
            return "INTEGER"
        if isinstance(val, float):
            return "REAL"
        return "TEXT"
    return "TEXT"


def write_sqlite(data: dict, db_path: Path) -> None:
    if db_path.exists():
        db_path.unlink()
    conn = sqlite3.connect(db_path)
    cur = conn.cursor()
    cur.execute("PRAGMA foreign_keys = OFF;")
    for tname in PK_DEFS:
        rows = data.get(tname, [])
        if not rows:
            continue
        cols = list(rows[0].keys())
        col_defs = []
        for c in cols:
            sql_t = _infer_sql_type(rows, c)
            if tname == "einsatz" and c == "detail":
                col_defs.append(f'"{c}" TEXT NOT NULL DEFAULT \'\'')
            else:
                col_defs.append(f'"{c}" {sql_t}')
        pk = ", ".join(f'"{c}"' for c in PK_DEFS[tname])
        constraints = [f"PRIMARY KEY ({pk})"] + FK_DDL.get(tname, [])
        cur.execute(f'CREATE TABLE "{tname}" ({", ".join(col_defs + constraints)})')
        col_names = ", ".join(f'"{c}"' for c in cols)
        placeholders = ", ".join("?" for _ in cols)
        cur.executemany(
            f'INSERT INTO "{tname}" ({col_names}) VALUES ({placeholders})',
            [[row.get(c) for c in cols] for row in rows],
        )
    # Abgeleitete Sicht für Unterrichtseinsätze (identisch zu VIEW_V2_CREATE_SQL in packages/schema/src/db.ts):
    # - koppelt Partner-Halbjahre nur, wenn beide im Status 'Planung' stehen,
    # - rechnet zum Halbjahresbeginn (sonst frühestes Segment im Halbjahr),
    # - trennt Ebenen-Überlagerung (Entscheidung > Vorbelegung > Vorschlag) nach doppelbesetzung.
    cur.execute("""
        CREATE VIEW v_einsatz_unterricht AS
        WITH plan_lgs AS (
            SELECT
                p.plan_id AS ziel_plan_id,
                p.gilt_ab AS plan_ab,
                p.gilt_bis AS plan_bis,
                l.lerngruppe_id,
                l.aufgabe_id
            FROM planstand p
            LEFT JOIN planstand p_partner
              ON p.partner_plan_id IS NOT NULL
             AND p_partner.plan_id = p.partner_plan_id
             AND p_partner.art <> 'Variante'
            JOIN lerngruppe l
              ON l.plan_id = p.plan_id
              OR (p.art = 'Planung' AND p_partner.art = 'Planung' AND l.plan_id = p_partner.plan_id)
            WHERE p.art <> 'Variante'
              AND (
                (p.halbjahr LIKE '%-1' AND l.gilt_in IN ('beide', 'nur 1. HJ'))
                OR (p.halbjahr LIKE '%-2' AND l.gilt_in IN ('beide', 'nur 2. HJ'))
              )
        ),
        kandidaten AS (
            SELECT
                pl.ziel_plan_id,
                pl.aufgabe_id,
                pl.lerngruppe_id,
                pl.plan_ab,
                z.person_id,
                z.gilt_ab,
                z.gilt_bis,
                z.deputat_stunden,
                z.doppelbesetzung,
                CASE WHEN z.gilt_ab <= pl.plan_ab AND z.gilt_bis >= pl.plan_ab THEN 1 ELSE 0 END AS aktiv_ab_beginn,
                CASE z.ebene
                    WHEN 'Entscheidung der Schulleitung' THEN 3
                    WHEN 'Vorbelegung der Schulleitung' THEN 2
                    ELSE 1
                END AS prio
            FROM plan_lgs pl
            JOIN zuteilung z
              ON z.lerngruppe_id = pl.lerngruppe_id
             AND z.gilt_ab <= pl.plan_bis
             AND z.gilt_bis >= pl.plan_ab
        ),
        stichtag_meta AS (
            SELECT
                ziel_plan_id,
                lerngruppe_id,
                doppelbesetzung,
                MAX(aktiv_ab_beginn) AS hat_beginn,
                MIN(gilt_ab) AS fruehestes_ab
            FROM kandidaten
            GROUP BY ziel_plan_id, lerngruppe_id, doppelbesetzung
        ),
        wirksame_zeitscheibe AS (
            SELECT k.*
            FROM kandidaten k
            JOIN stichtag_meta sm
              ON sm.ziel_plan_id = k.ziel_plan_id
             AND sm.lerngruppe_id = k.lerngruppe_id
             AND sm.doppelbesetzung = k.doppelbesetzung
            WHERE (sm.hat_beginn = 1 AND k.aktiv_ab_beginn = 1)
               OR (sm.hat_beginn = 0 AND k.gilt_ab = sm.fruehestes_ab)
        ),
        max_prio AS (
            SELECT ziel_plan_id, lerngruppe_id, doppelbesetzung, MAX(prio) AS best_prio
            FROM wirksame_zeitscheibe
            GROUP BY ziel_plan_id, lerngruppe_id, doppelbesetzung
        )
        SELECT
            r.person_id,
            r.aufgabe_id,
            r.ziel_plan_id AS plan_id,
            SUM(CASE WHEN r.doppelbesetzung = 0 THEN r.deputat_stunden ELSE 0.0 END) AS unterrichtsstunden,
            SUM(CASE WHEN r.doppelbesetzung = 1 THEN r.deputat_stunden ELSE 0.0 END) AS doppelbesetzung_std
        FROM wirksame_zeitscheibe r
        JOIN max_prio m
          ON m.ziel_plan_id = r.ziel_plan_id
         AND m.lerngruppe_id = r.lerngruppe_id
         AND m.doppelbesetzung = r.doppelbesetzung
         AND m.best_prio = r.prio
        GROUP BY r.person_id, r.aufgabe_id, r.ziel_plan_id
    """)
    cur.execute("PRAGMA foreign_keys = ON;")
    fk_errors = cur.execute("PRAGMA foreign_key_check;").fetchall()
    assert not fk_errors, f"SQLite-FK-Prüfung fehlgeschlagen: {fk_errors[:5]}"
    # Prüfe v_einsatz_unterricht über 2026/27-1, 2027/28-1 und 2027/28-2 (inkl. Halbjahreswechsel!)
    s26 = cur.execute("SELECT ROUND(SUM(unterrichtsstunden + doppelbesetzung_std), 2) FROM v_einsatz_unterricht WHERE plan_id = '2026/27-1'").fetchone()[0]
    hof_hj1 = cur.execute("SELECT ROUND(SUM(unterrichtsstunden), 2) FROM v_einsatz_unterricht WHERE plan_id = '2027/28-1' AND person_id = 'P_001'").fetchone()[0]
    hof_hj2 = cur.execute("SELECT ROUND(SUM(unterrichtsstunden), 2) FROM v_einsatz_unterricht WHERE plan_id = '2027/28-2' AND person_id = 'P_001'").fetchone()[0]
    p7_hj1 = cur.execute("SELECT ROUND(SUM(unterrichtsstunden), 2) FROM v_einsatz_unterricht WHERE plan_id = '2027/28-1' AND person_id = 'P_007'").fetchone()[0]
    p7_hj2 = cur.execute("SELECT ROUND(SUM(unterrichtsstunden), 2) FROM v_einsatz_unterricht WHERE plan_id = '2027/28-2' AND person_id = 'P_007'").fetchone()[0]
    assert s26 == 1418.0, f"v_einsatz_unterricht 2026/27-1 erwartet 1418.0, ist {s26}"
    assert hof_hj1 == 23.0 and hof_hj2 == 21.0, f"HOF 2027/28 erwartet 23.0/21.0, ist {hof_hj1}/{hof_hj2}"
    assert p7_hj1 == 8.0 and p7_hj2 == 10.0, f"P_007 2027/28 erwartet 8.0/10.0, ist {p7_hj1}/{p7_hj2}"
    conn.commit()
    conn.close()


def main() -> None:
    parser = argparse.ArgumentParser(description="Erzeugt den synthetischen Musterschul-Datensatz (B4).")
    parser.add_argument("--sqlite", action="store_true", help="Zusätzlich lokale SQLite-Datei erzeugen.")
    args = parser.parse_args()

    out_dir = Path(__file__).resolve().parent
    data = build_dataset()
    stats = validate_and_report(data)

    json_path = out_dir / "musterschule.json"
    json_path.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    if args.sqlite:
        write_sqlite(data, out_dir / "musterschule.sqlite")

    print("Musterschul-Datensatz erzeugt und geprüft:")
    for k, v in stats.items():
        print(f"  {k}: {v}")


if __name__ == "__main__":
    main()

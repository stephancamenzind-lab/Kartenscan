/* Kartenscan – erkennt Kontaktfelder aus dem OCR-Text einer Visitenkarte.
   Läuft im Browser (window.KSParse) und in Node (module.exports) für Tests. */
(function (root) {
  "use strict";

  const LEGAL = /\b(AG|GmbH|SA|S\.A\.|Sàrl|Sarl|SARL|Sagl|SAGL|SNC|Ltd\.?|LLC|Inc\.?|Corp\.?|KG|OHG|e\.K\.|eG|Co\.|Genossenschaft|Holding|Stiftung|Verein|Treuhand|Group|Gruppe|Partners?|Associates|Consulting|Services|Solutions|Technologies|Systems|Bank|Versicherung|Assurances?|Assicurazioni|Immobilien|Architekten|Anwälte|Rechtsanwälte|Kanzlei|Studio|Atelier|Praxis|Klinik|Hotel|Restaurant|Garage)\b/i;
  const FUNC = /\b(CEO|CFO|CTO|COO|CMO|CIO|CDO|VR|Verwaltungsrat\w*|Präsident\w*|President|Président\w*|Presidente|Vizepräsident\w*|Vice|Geschäftsführ\w*|Geschäftsleit\w*|Inhaber\w*|Owner|Gründer\w*|Founder|Co-Founder|Cofounder|Gründerin|Fondat\w*|Entrepreneur\w*|Unternehmer\w*|Moderator\w*|Journalist\w*|Joumalist\w*|Creator\w*|Redaktor\w*|Redakteur\w*|Reporter\w*|Fotograf\w*|Photograph\w*|Autor\w*|Author|Influencer\w*|Künstler\w*|Texter\w*|Imprenditor\w*|Mitinhaber\w*|Partner\w*|Associé\w*|Socio|Leiter\w*|Leitung|Head|Teamleit\w*|Bereichsleit\w*|Abteilungsleit\w*|Projektleit\w*|Filialleit\w*|Manager\w*|Managing|Direktor\w*|Director|Directeur|Directrice|Direttore|Direttrice|Berater\w*|Beraterin|Consultant|Conseill\w*|Consulente|Verkauf\w*|Vertrieb\w*|Sales|Vente\w*|Vendite|Marketing|Account|Key|Officer|Executive|Senior|Junior|Assistent\w*|Assistant\w*|Assistente|Sachbearbeit\w*|Spezialist\w*|Specialist|Spécialiste|Specialista|Fachfrau|Fachmann|Fach\w+|Ingenieur\w*|Engineer|Ingénieur\w*|Ingegnere|Architekt\w*|Architect\w*|Architecte|Architetto|Entwickler\w*|Developer|Designer\w*|Treuhänder\w*|Anwalt|Anwältin|Rechtsanwält\w*|Avocat\w*|Avvocato|Notar\w*|Arzt|Ärztin|Médecin|Medico|Agent\w*|Agente|Makler\w*|Broker|Coach|Trainer\w*|Responsable|Responsabile|Chef\w*|Capo|Collaborat\w*|Mitarbeiter\w*|Kundenberat\w*|Kundenbetreu\w*|Analyst\w*|Controller|Buchhalt\w*|Lehrer\w*|Professor\w*|Prof\.|Dr\.|Dipl\.|lic\.|MBA|MSc|BSc|eidg\.)/;
  const STREET = /(strasse|straße|str\.|gasse|weg|platz|allee|ring|rain|halde|matte|hof|graben|quai|ufer|steig|stutz|rue|route|chemin|ch\.|avenue|av\.|boulevard|bd\.?|place|impasse|via|viale|piazza|corso|vicolo|largo|street|road|lane|drive|square|postfach|case postale|casella postale|p\.?o\.? box)\b/i;
  // Funktion auch in GROSSSCHRIFT erkennen ("FOUNDER | ENTREPRENEUR")
  const isFunc = l => FUNC.test(l) || FUNC.test(String(l).toLowerCase().replace(/(^|[\s\-\/|])([a-zäöüéè])/g, (m, a, b) => a + b.toUpperCase()));
  const DEPT = /\b(Abteilung|Department|Dept\.?|Département|Departement|Dipartimento|Bereich|Division|Team|Service|Servizio|Amt|Ämter|Direktion|Sektion|Dienststelle|Fachstelle|Generalsekretariat|Staatskanzlei|Office|Ufficio)\b/i;
  // Behörden und Institutionen: zählen als Firma, nie als Name
  const GOV = /\b(Kanton|Canton|Cantone|Gemeinde|Stadt|Ville|Città|Comune|Bundesamt|Eidgenössisch\w*|Confédération|Eidgenossenschaft|Universität|Université|Università|Hochschule|Fachhochschule|Spital|Hôpital|Ospedale|Polizei|Police|Polizia)\b/i;
  // Verbindungswörter kommen in Namen nicht vor ("Wirtschaft und Inneres")
  const CONNECT = /(^|\s)(und|für|fuer|and|for|of|et|pour|per|e|&)(\s|$)/i;
  const NAME_PARTICLE = /^(von|van|de|di|da|del|della|der|den|du|le|la|zu|zur|ten|ter|vom|dos|das)$/i;
  const WEBMAIL = /^(gmail|googlemail|bluewin|gmx|hotmail|outlook|live|yahoo|icloud|me|mac|sunrise|hispeed|swissonline|web|t-online|freesurf|orange|proton|protonmail|yandex|aol|msn|vtxmail|green|quickline)\./i;
  const COUNTRY_BY_CODE = { "41": "Schweiz", "49": "Deutschland", "43": "Österreich", "33": "Frankreich", "39": "Italien", "423": "Liechtenstein", "44": "Grossbritannien", "1": "USA", "31": "Niederlande", "32": "Belgien", "352": "Luxemburg", "34": "Spanien" };
  const COUNTRY_PREFIX = { CH: "Schweiz", D: "Deutschland", DE: "Deutschland", A: "Österreich", AT: "Österreich", FL: "Liechtenstein", LI: "Liechtenstein", F: "Frankreich", FR: "Frankreich", I: "Italien", IT: "Italien" };
  const COUNTRY_WORDS = [[/\b(Schweiz|Switzerland|Suisse|Svizzera|Swiss)\b/i, "Schweiz"], [/\b(Deutschland|Germany|Allemagne|Germania)\b/i, "Deutschland"], [/\b(Österreich|Austria|Autriche)\b/i, "Österreich"], [/\b(Liechtenstein)\b/i, "Liechtenstein"], [/\b(Frankreich|France|Francia)\b/i, "Frankreich"], [/\b(Italien|Italy|Italie|Italia)\b/i, "Italien"]];

  function clean(s) {
    s = s.replace(/\b([Jj])oumal/g, "$1ournal").replace(/([A-Za-zÀ-ÿ])\s*[|¦·•●]\s*(?=[A-Za-zÀ-ÿ])/g, "$1 / ").replace(/[|•·●▪■◆►»«“”„"\\_~^`{}\[\]<>¦©®™]/g, " ").replace(/\s{2,}/g, " ").trim();
    // Logo- und Störzeichen am Anfang/Ende entfernen (z. B. "x \\ Cura Group", "= Muster AG")
    let prev;
    do {
      prev = s;
      s = s.replace(/^[^A-Za-zÀ-ÿ0-9+(@]+/, "")
           .replace(/^(?:[A-Za-zÀ-ÿ]{1,2}|\d)\s+(?=[A-ZÀ-Ý0-9+(][A-Za-zÀ-ÿ]{2,})(?![A-Za-zÀ-ÿ]{1,2}\s*$)/, m => /^(Dr|St|Le|La|Il|De|Di|Da|Du|El|Al|AG|SA)\s+$/i.test(m) ? m : "")
           .replace(/[^A-Za-zÀ-ÿ0-9).\/]+$/, "")
           .trim();
    } while (s !== prev);
    return s;
  }
  // Störtext rund um ein Feld entfernen: "PIE = Geschäftsführer SS" -> "Geschäftsführer"
  const KEEP_SHORT = /^(AG|SA|AB|KG|Co\.?|eG|e\.V\.|Dr\.?|St\.?|Le|La|De|Di|Da|Du|El|Al|di|de|da|du|la|le|&|und|et|e|of|im|am|an|in|zu|für|pour|per|IT|HR|PR|UX|VR|EU)$/;
  function tidy(s) {
    if (!s) return s;
    const segs = s.split(/\s+[=|:;~*#+]+\s+|\s{3,}/).map(x => x.trim()).filter(Boolean);
    if (segs.length > 1) s = segs.reduce((a, b) => b.replace(/[^A-Za-zÀ-ÿ]/g, "").length > a.replace(/[^A-Za-zÀ-ÿ]/g, "").length ? b : a);
    let w = s.split(/\s+/);
    while (w.length > 1 && w[w.length - 1].replace(/[^A-Za-zÀ-ÿ0-9]/g, "").length <= 2 && !KEEP_SHORT.test(w[w.length - 1]) && !/^\d+$/.test(w[w.length - 1])) w.pop();
    while (w.length > 1 && w[0].replace(/[^A-Za-zÀ-ÿ0-9]/g, "").length <= 2 && !KEEP_SHORT.test(w[0])) w.shift();
    return w.join(" ").replace(/[\s,;:=\-]+$/, "").trim();
  }
  function cap(w) { return w ? w.charAt(0).toUpperCase() + w.slice(1).toLowerCase() : w; }
  // Häufige Vornamen (CH/DE/FR/IT/EN), um "stefanstreit@…" in Vor- und Nachname zu trennen
  const FIRST = ("adrian alain albert alessandro alex alexander alexandra alfred alice andrea andreas angela anja anna anne annette antoine anton antonio barbara beat beatrice bernhard bettina brigitte bruno carla carlo carmen caroline catherine christian christina christine christoph claudia claudio corinne cornelia daniel daniela david denise dieter dominik doris eduard elena elisabeth emma eric erich erika esther eva fabian fabienne felix franz françois frank franziska fritz gabriel gabriela georg gerhard giovanni giuseppe hans hansjörg hanspeter heidi heinz helen helena hugo isabelle jacques jan jana jean jens johann johannes jonas josef judith julia jürg jürgen karin karl katharina kevin klaus kurt lars laura laurent lea lena lisa luca lucas lukas manuel manuela marc marcel marco maria marie marina mario markus martin martina mathias matthias max michael michel michèle monika nadia nadine natalie nicolas nicole nina oliver pascal patrick paul peter philipp philippe pierre rafael ralph raphael regula reto rené richard rita robert roger roland roman rosa ruth sabine sabrina samuel sandra sara sarah silvia simon simone sonja stefan stefanie stephan stephanie susanne sven thomas tobias ueli urs ursula valentin vera verena walter werner willi yves").split(" ");
  function splitLocal(lp, words) {
    lp = lp.toLowerCase().replace(/[^a-zà-ÿ]/g, "");
    if (lp.length < 6) return null;
    const plain = x => x.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    let best = "";
    for (const c of FIRST.concat(words.map(w => w.toLowerCase()).filter(w => w.length >= 3))) {
      const n = plain(c);
      if (n.length > best.length && plain(lp).startsWith(n) && lp.length - n.length >= 3) best = n;
    }
    return best ? [cap(best), cap(lp.slice(best.length))] : null;
  }

  // ---------- Telefon ----------
  function normPhone(raw, defCode) {
    let s = raw.replace(/\(0\)/g, "").replace(/[^\d+]/g, "");
    if (s.startsWith("00")) s = "+" + s.slice(2);
    if (!s.startsWith("+")) {
      if (s.startsWith("0")) s = "+" + (defCode || "41") + s.slice(1);
      else return raw.trim();
    }
    const d = s.slice(1);
    if (d.startsWith("41") && d.length === 11) { // +41 79 123 45 67
      const n = d.slice(2);
      return "+41 " + n.slice(0, 2) + " " + n.slice(2, 5) + " " + n.slice(5, 7) + " " + n.slice(7);
    }
    if (d.startsWith("423") && d.length === 10) return "+423 " + d.slice(3, 6) + " " + d.slice(6, 8) + " " + d.slice(8);
    let cc = ["423", "352"].find(c => d.startsWith(c)) || (d.startsWith("1") ? "1" : d.slice(0, 2));
    const rest = d.slice(cc.length);
    return "+" + cc + " " + rest.replace(/(\d{3,4})(?=\d{3,})/, "$1 ").trim();
  }
  function isMobile(norm) {
    return /^\+41 7[5-9]/.test(norm) || /^\+49 1[5-7]/.test(norm) || /^\+43 6/.test(norm) || /^\+33 [67]/.test(norm) || /^\+39 3/.test(norm) || /^\+423 [67]/.test(norm) || /^\+44 7/.test(norm);
  }
  const PHONE_RE = /(?:\+|00)?\s?\d[\d\s\/().\-–]{6,}\d/g;
  function phoneLabel(before) {
    const b = before.toLowerCase();
    if (/(fax|telefax|\bf\b|f\.)\s*[:.]?\s*$/.test(b)) return "fax";
    if (/(mobile?|mob\.?|natel|handy|cell|portable|cellulare|\bm\b|m\.)\s*[:.]?\s*$/.test(b)) return "mobil";
    if (/(tel\.?|telefon|téléphone|telefono|phone|direkt|direct|diretto|office|büro|zentrale|\bt\b|t\.|\bp\b|d\.|\bd\b)\s*[:.]?\s*$/.test(b)) return "telefon";
    return "";
  }

  // ---------- Hauptfunktion ----------
  // Umlaute, die die Texterkennung verschluckt hat, für häufige Wörter wiederherstellen
  const UML_PARTS = [["geschaft", "geschäft"], ["fuhrer", "führer"], ["fuhrung", "führung"], ["prasident", "präsident"], ["verkaufer", "verkäufer"], ["burо", "büro"], ["buro", "büro"], ["ubersetz", "übersetz"], ["unterstutz", "unterstütz"], ["glaubig", "gläubig"], ["arztin", "ärztin"], ["zahnarzt", "zahnarzt"], ["kuche", "küche"], ["schreinerei", "schreinerei"], ["mobel", "möbel"], ["losung", "lösung"], ["beratungsstelle", "beratungsstelle"], ["grunder", "gründer"], ["eigentumer", "eigentümer"], ["inhaberin", "inhaberin"], ["sachbearbeiter", "sachbearbeiter"], ["anwaltin", "anwältin"], ["rechtsanwalt", "rechtsanwalt"], ["treuhander", "treuhänder"], ["gartner", "gärtner"], ["backer", "bäcker"], ["metzgerei", "metzgerei"], ["vermogen", "vermögen"], ["immobilien", "immobilien"], ["strasse", "strasse"], ["platz", "platz"]];
  const UML_WORDS = { zurich: "Zürich", kusnacht: "Küsnacht", mannedorf: "Männedorf", bulach: "Bülach", dubendorf: "Dübendorf", wadenswil: "Wädenswil", pfaffikon: "Pfäffikon", ruti: "Rüti", munsingen: "Münsingen", koniz: "Köniz", gumligen: "Gümligen", altstatten: "Altstätten", munchenstein: "Münchenstein", munchen: "München", koln: "Köln", dusseldorf: "Düsseldorf", nurnberg: "Nürnberg", osterreich: "Österreich", fur: "für", uber: "über", fuer: "für", grusse: "Grüsse", horgen: "Horgen", walchwil: "Walchwil", hunenberg: "Hünenberg", kussnacht: "Küssnacht", stafa: "Stäfa", zollikerberg: "Zollikerberg", rapperswil: "Rapperswil", wetzikon: "Wetzikon", frauenfeld: "Frauenfeld", schonenwerd: "Schönenwerd", munchwilen: "Münchwilen", gossau: "Gossau", dottikon: "Dottikon", bruttisellen: "Brüttisellen", glattbrugg: "Glattbrugg", nanikon: "Nänikon", fallanden: "Fällanden", wurenlos: "Würenlos", murten: "Murten", thorishaus: "Thörishaus", basel: "Basel", genf: "Genf", neuchatel: "Neuchâtel", geneve: "Genève" };
  function fixUmlauts(s) {
    if (!s || /[äöüÄÖÜéèàâç]/.test(s)) return s;
    return s.replace(/[A-Za-z]{3,}/g, w => {
      const lw = w.toLowerCase();
      if (UML_WORDS[lw] && UML_WORDS[lw] !== w) { const r = UML_WORDS[lw]; return w === w.toUpperCase() && w.length > 1 ? r.toUpperCase() : (w[0] === w[0].toLowerCase() ? r.toLowerCase() : r); }
      let out = lw;
      for (const [a, b] of UML_PARTS) if (out.includes(a)) out = out.split(a).join(b);
      if (out === lw) return w;
      if (w === w.toUpperCase()) return out.toUpperCase();
      return w[0] === w[0].toUpperCase() ? out.charAt(0).toUpperCase() + out.slice(1) : out;
    });
  }
  function parse(front, back) {
    const f = { vorname: "", nachname: "", firma: "", funktion: "", abteilung: "", mobil: "", telefon: "", email: "", web: "", strasse: "", plz: "", ort: "", land: "", fax: "", notiz: "" };
    const allText = [front || "", back || ""].join("\n");
    let lines = allText.split(/\r?\n/).map(clean).map(fixUmlauts).filter(l => l.length >= 2 && /[A-Za-zÀ-ÿ0-9]/.test(l) && (l.replace(/[^A-Za-zÀ-ÿ0-9]/g, "").length / l.length) > 0.45);
    const used = new Set();

    // E-Mail
    const fixedText = allText.replace(/\s*(@|\(at\)|\[at\])\s*/gi, "@").replace(/@\s*\./g, "@");
    const em = fixedText.match(/[A-Z0-9._%+\-]+@[A-Z0-9.\-]+\.[A-Z]{2,}/i);
    if (em) f.email = em[0].replace(/^[._%+\-]+/, "").replace(/[.,;_\-]+$/, "").toLowerCase();
    lines.forEach((l, i) => { if (/@|\(at\)/i.test(l) && !/\d{4,}/.test(l.replace(/\S+@\S+/, ""))) used.add(i); });
    const emailDomain = f.email ? f.email.split("@")[1] : "";
    const emailLocal = f.email ? f.email.split("@")[0] : "";

    // Web-Adressen reparieren, die die Erkennung verstümmelt hat: "WWw.cura-group, ch 3 BS" -> "www.cura-group.ch"
    const TLD = "ch|com|de|li|at|fr|it|net|org|swiss|eu|io|info|biz|co|app|shop|online";
    lines = lines.map(l => {
      if (/@/.test(l)) return l;
      let m = l.match(new RegExp("\\b(?:https?\\s*[:;]\\s*/+\\s*)?[wW]{2,3}\\s*[.,]\\s*([A-Za-z0-9][A-Za-z0-9\\-]*(?:\\s*[.,]\\s*[A-Za-z0-9\\-]+)*?)\\s*[.,]\\s*(" + TLD + ")\\b", "i"));
      if (m) {
        const rest = l.slice(m.index + m[0].length).trim();
        return (l.slice(0, m.index) + " www." + m[1].replace(/\s*[.,]\s*/g, ".").toLowerCase() + "." + m[2].toLowerCase() + (rest.replace(/[^A-Za-zÀ-ÿ0-9]/g, "").length > 4 ? " " + rest : "")).trim();
      }
      m = l.match(new RegExp("^([A-Za-z0-9][A-Za-z0-9\\-]{2,})\\s*,\\s*(" + TLD + ")\\b", "i"));
      if (m) return (m[1] + "." + m[2]).toLowerCase();
      return l;
    });
    // Web
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i];
      if (/@/.test(l)) continue;
      const m = l.match(/\b(?:https?:\/\/)?(?:www\.)?[a-z0-9][a-z0-9\-]*(?:\.[a-z0-9\-]+)*\.(?:ch|com|de|li|at|fr|it|net|org|swiss|eu|io|info|biz|co|app|shop|online|digital|tech|ag|gmbh|zuerich|bern|luzern|basel|geneve|ticino)\b(?:\/[^\s]*)?/i);
      if (m && !/linkedin|xing|facebook|instagram|twitter/i.test(m[0])) {
        if (!f.web || /www\./i.test(m[0])) f.web = m[0].replace(/^https?:\/\//i, "").replace(/\/$/, "").toLowerCase();
        if (l.replace(m[0], "").replace(/[^A-Za-zÀ-ÿ]/g, "").length < 6) used.add(i);
      }
    }
    if (!f.web && emailDomain && !WEBMAIL.test(emailDomain)) f.web = "www." + emailDomain;

    // Land aus Vorwahl / Text (für Telefon-Default)
    let defCode = "41";
    const ccM = allText.match(/(?:^|[^\d])(?:\+\s?|00)(423|352|41|49|43|33|39|44|31|32|34|1)\b/);
    if (ccM) defCode = ccM[1];

    // Telefon
    const phones = [];
    lines.forEach((l, i) => {
      if (/@/.test(l)) return;
      let m; PHONE_RE.lastIndex = 0;
      let hit = false;
      while ((m = PHONE_RE.exec(l))) {
        const digits = m[0].replace(/\D/g, "");
        if (digits.length < 9 || digits.length > 15) continue;
        if (/^(CH|D|A|F|I|FL)?-?\d{4,5}\s+[A-Za-zÀ-ÿ]/.test(l.slice(m.index)) && digits.length <= 5) continue;
        const label = phoneLabel(l.slice(0, m.index));
        const norm = normPhone(m[0], defCode);
        phones.push({ label, norm });
        hit = true;
      }
      if (hit && l.replace(PHONE_RE, "").replace(/(tel|telefon|phone|fax|mobile?|natel|direkt|direct|zentrale|[tfmdp])\.?\s*:?/gi, "").replace(/[^A-Za-zÀ-ÿ]/g, "").length < 4) used.add(i);
    });
    for (const p of phones) {
      let k = p.label || (isMobile(p.norm) ? "mobil" : "telefon");
      if (f[k]) { if (k === "telefon" && !f.mobil && isMobile(p.norm)) k = "mobil"; else if (f[k] === p.norm) continue; else { f.notiz += (f.notiz ? "\n" : "") + "Weitere Nummer: " + p.norm; continue; } }
      f[k] = p.norm;
    }

    // PLZ / Ort
    for (let i = 0; i < lines.length; i++) {
      if (used.has(i)) continue;
      const l = lines[i];
      const m = l.match(/(?:^|[\s,])(?:(CH|D|DE|A|AT|FL|LI|F|FR|I|IT)\s?[-–]\s?)?(\d{4,5})\s+([A-ZÄÖÜÉÈÀ][A-Za-zÀ-ÿ.'\- ]{1,40}?)(?:\s*[,/]|$)/);
      if (m && !/@/.test(l)) {
        f.plz = m[2]; f.ort = m[3].trim().replace(/\s+(Schweiz|Switzerland|Suisse|Svizzera|Deutschland|Germany|Österreich|Austria)$/i, "");
        if (m[1]) f.land = COUNTRY_PREFIX[m[1].toUpperCase()] || "";
        used.add(i);
        // Strasse in derselben Zeile (vor der PLZ)?
        const pre = l.slice(0, m.index).replace(/[,\s]+$/, "");
        if (pre && /\d/.test(pre) && !f.strasse) f.strasse = pre;
        // sonst Zeile davor
        if (!f.strasse) {
          for (let j = i - 1; j >= Math.max(0, i - 2); j--) {
            if (!used.has(j) && (STREET.test(lines[j]) || /^[A-ZÄÖÜ][A-Za-zÀ-ÿ.\- ]+\s\d+[a-zA-Z]?$/.test(lines[j]))) { f.strasse = lines[j]; used.add(j); break; }
          }
        }
        break;
      }
    }
    if (!f.strasse) {
      const i = lines.findIndex((l, i) => !used.has(i) && STREET.test(l) && /\d/.test(l));
      if (i >= 0) { f.strasse = lines[i]; used.add(i); }
    }
    for (const [re, name] of COUNTRY_WORDS) if (re.test(allText)) { if (!f.land) f.land = name; lines.forEach((l, i) => { if (l.replace(re, "").trim().length < 2) used.add(i); }); }
    if (!f.land) {
      if (COUNTRY_BY_CODE[defCode] && (ccM || f.plz)) f.land = (f.plz && f.plz.length === 4 && defCode === "41") || defCode !== "41" ? COUNTRY_BY_CODE[defCode] : (f.plz.length === 4 ? "Schweiz" : "");
      else if (/\.ch$/.test(f.web) && f.plz.length === 4) f.land = "Schweiz";
      else if (/\.de$/.test(f.web) && f.plz.length === 5) f.land = "Deutschland";
    }

    // Einzelnes Stichwort auf eigener Zeile ("DEPARTEMENT" / "WIRTSCHAFT UND INNERES") mit der nächsten Zeile verbinden
    for (let i = 0; i < lines.length - 1; i++) {
      if (!used.has(i) && !used.has(i + 1) && /^\S+$/.test(lines[i]) && (DEPT.test(lines[i]) || GOV.test(lines[i])) && !/\d|@/.test(lines[i + 1])) {
        lines[i] = lines[i] + " " + lines[i + 1]; lines.splice(i + 1, 1);
        const nu = new Set(); used.forEach(u => nu.add(u > i + 1 ? u - 1 : u)); used.clear(); nu.forEach(u => used.add(u));
      }
    }
    // Abteilung
    lines.forEach((l, i) => { if (!used.has(i) && DEPT.test(l) && !GOV.test(l) && l.split(" ").length <= 7 && (f.abteilung.match(/,/g) || []).length < 2) { f.abteilung = (f.abteilung ? f.abteilung + ", " : "") + tidy(l); used.add(i); } });

    // Firma
    const LEGAL_FORM = /\b(AG|GmbH|SA|S\.A\.|Sàrl|Sarl|SARL|Sagl|SAGL|SNC|Ltd\.?|LLC|Inc\.?|Corp\.?|KG|OHG|e\.K\.|eG|Genossenschaft|Stiftung|Verein)\b/;
    const firmaOk = (l, i) => !used.has(i) && !isFunc(l.replace(/\bPartner\w*/i, "")) && l.length <= 60;
    let firmaIdx = lines.findIndex((l, i) => firmaOk(l, i) && LEGAL_FORM.test(l));
    if (firmaIdx < 0) firmaIdx = lines.findIndex((l, i) => firmaOk(l, i) && LEGAL.test(l));
    if (firmaIdx < 0) firmaIdx = lines.findIndex((l, i) => firmaOk(l, i) && GOV.test(l) && l.split(" ").length <= 6);
    if (firmaIdx >= 0) { f.firma = tidy(lines[firmaIdx]); used.add(firmaIdx); }

    // Name
    const localParts = emailLocal.toLowerCase().split(/[._\-]/).filter(x => x.length >= 2 && !/^(work|job|office|business|biz|private|privat|priv|mail|email|kontakt|contact|info|pro|official|\d+)$/.test(x));
    // Einzelne Störbuchstaben am Zeilenanfang/-ende weg ("ANJA SCHAUBLIN N", "SY anja…")
    lines = lines.map(l => /@|\d/.test(l) ? l : l.replace(/^([A-Za-zÀ-ÿ]{1,2}\s+)(?=[A-ZÄÖÜ][A-Za-zÀ-ÿ]{2,}\s+[A-ZÄÖÜ])/, "").replace(/\s+[A-Za-zÀ-ÿ]$/, ""));
    let best = null;
    lines.forEach((l, i) => {
      if (used.has(i) || /\d|@|\//.test(l)) return;
      const words = l.replace(/,.*$/, "").split(/\s+/).filter(Boolean);
      if (words.length < 2 || words.length > 5) return;
      const core = words.filter(w => !/^(Dr\.?|Prof\.?|Dipl\.?|lic\.?|med\.?|phil\.?|iur\.?|rer\.?|nat\.?|Ing\.?|MBA|MSc|BSc|PhD)$/i.test(w));
      if (core.length < 2 || core.length > 4) return;
      if (!core.every(w => /^[A-ZÄÖÜÉÈÀÂÎÔÇ][A-Za-zÀ-ÿ'’\-]+\.?$/.test(w) || NAME_PARTICLE.test(w))) return;
      if (!core.every(w => /[aeiouyäöüéèêàâîôûAEIOUYÄÖÜÉÈ]/.test(w))) return;
      if (core.filter(w => w.replace(/[^A-Za-zÀ-ÿ]/g, "").length >= 3).length < 2) return;
      if (LEGAL.test(l) || STREET.test(l) || DEPT.test(l) || GOV.test(l) || CONNECT.test(l)) return;
      let score = 0;
      const lw = core.map(w => w.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, ""));
      for (const lp of localParts) {
        const lpn = lp.normalize("NFD").replace(/[̀-ͯ]/g, "");
        if (lw.some(w => w.replace(/[^a-z]/g, "") === lpn || (lpn.length >= 4 && w.startsWith(lpn)))) score += 4;
      }
      if (emailLocal.length >= 2 && lw.length && emailLocal.toLowerCase().startsWith(lw[0][0]) && emailLocal.toLowerCase().includes(lw[lw.length - 1].replace(/[^a-z]/g, ""))) score += 3;
      if (isFunc(core.join(" "))) { if (score < 4) return; score -= 3; }
      if (core.length === 2) score += 1;
      if (FIRST.includes(lw[0].replace(/[^a-zà-ÿ]/g, ""))) score += 2; // beginnt mit bekanntem Vornamen
      if (l === l.toUpperCase() && l.length > 3) score -= 0.5;
      score -= i * 0.1;
      if (!best || score > best.score) best = { i, score, words };
    });
    // Unsichere Namen weglassen: ohne Bezug zur E-Mail und ohne bekannten Vornamen müssen beide Teile wie Namen aussehen
    if (best && best.score < 4) {
      const ws = best.words.map(w => w.replace(/[^A-Za-zÀ-ÿ'’\-]/g, "")).filter(w => !NAME_PARTICLE.test(w));
      const known = FIRST.includes((ws[0] || "").toLowerCase());
      if (!known && !(ws.length >= 2 && ws.every(w => w.length >= 4))) best = null;
    }
    if (best && best.score > -2) {
      used.add(best.i);
      let w = tidy(best.words.join(" ")).split(/\s+/);
      // Passt die E-Mail (vorname.nachname), Wörter davor ohne Treffer weglassen (z. B. Störtext vom QR-Code)
      const norm = x => x.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z]/g, "");
      const hit = w.map(x => localParts.some(lp => { const a = norm(x), b = lp.normalize("NFD").replace(/[\u0300-\u036f]/g, ""); return a && (a === b || (b.length >= 4 && a.startsWith(b)) || (a.length >= 4 && b.includes(a))); }));
      const firstHit = hit.indexOf(true);
      if (hit.filter(Boolean).length >= 2 && firstHit > 0) w = w.slice(firstHit).concat([]);
      if (w.every(x => x === x.toUpperCase())) w = w.map(x => x.split("-").map(cap).join("-"));
      let k = w.length - 1;
      while (k > 1 && NAME_PARTICLE.test(w[k - 1])) k--;
      f.vorname = w.slice(0, k).join(" ");
      f.nachname = w.slice(k).join(" ");
    } else if (localParts.length >= 2 && !/^(info|kontakt|contact|office|mail|admin|sales|verkauf|support|hello|hallo)$/.test(localParts[0])) {
      f.vorname = cap(localParts[0]); f.nachname = cap(localParts[localParts.length - 1]);
    } else if (localParts.length === 1 && !/^(info|kontakt|contact|office|mail|admin|sales|verkauf|support|hello|hallo|team|empfang|reception|buchhaltung)/.test(localParts[0])) {
      // "stefanstreit@…": Vorname aus Liste oder aus einem erkannten Wort abtrennen
      const sp = splitLocal(localParts[0], allText.split(/[^A-Za-zÀ-ÿ]+/).filter(w => /^[A-ZÄÖÜ]/.test(w)));
      if (sp) { f.vorname = sp[0]; f.nachname = sp[1]; }
    }

    // Name und Funktion auf einer Zeile ("Stefan Streit Geschäftsführer"): Funktion abtrennen
    if (f.nachname && isFunc(f.nachname) && !f.funktion) {
      const parts = (f.vorname + " " + f.nachname).split(/\s+/), fi = parts.findIndex(w => isFunc(w));
      if (fi >= 2) { f.funktion = parts.slice(fi).join(" "); f.vorname = parts.slice(0, fi - 1).join(" "); f.nachname = parts[fi - 1]; }
    }
    // Sicherheitsnetz: Name fehlt, E-Mail heisst vorname.nachname@…
    if (!f.vorname && !f.nachname && localParts.length >= 2 && !/^(info|kontakt|contact|office|mail|admin|sales|verkauf|support|hello|hallo)$/.test(localParts[0])) {
      f.vorname = cap(localParts[0]); f.nachname = localParts.slice(1).map(cap).join(" ");
    }

    // Umlaut aus der E-Mail zurückholen: "Schaublin" + anjaschaeublin@ -> "Schäublin"
    if (emailLocal) {
      const el = emailLocal.toLowerCase(), tr = w => w.toLowerCase().replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue");
      const fixU = w => { if (!w || w.length < 3 || el.includes(tr(w))) return w;
        for (let i = 0; i < w.length; i++) { const U = { a: "ä", o: "ö", u: "ü", A: "Ä", O: "Ö", U: "Ü" }[w[i]]; if (!U) continue; const v = w.slice(0, i) + U + w.slice(i + 1); if (el.includes(tr(v))) return v; }
        return w; };
      f.vorname = f.vorname.split(" ").map(fixU).join(" "); f.nachname = f.nachname.split(" ").map(fixU).join(" ");
    }

    // Funktion
    const funcIdx = lines.findIndex((l, i) => !used.has(i) && isFunc(l) && !/@/.test(l) && l.length <= 70);
    if (funcIdx >= 0) {
      f.funktion = tidy(lines[funcIdx].replace(/\s+[I|l1¦]\s+/g, " \u2502 ")).replace(/\s*\u2502\s*/g, " | ").replace(/\s+\/\s+/g, " | "); used.add(funcIdx);
      if (funcIdx + 1 < lines.length && !used.has(funcIdx + 1) && isFunc(lines[funcIdx + 1]) && lines[funcIdx + 1].length < 40) { f.funktion += ", " + lines[funcIdx + 1]; used.add(funcIdx + 1); }
    }

    // Firma ohne Rechtsform: grösste/oberste übrige Zeile oder aus E-Mail-Domain
    if (!f.firma) {
      const i = lines.findIndex((l, i) => !used.has(i) && !/\d|@/.test(l) && l.replace(/[^A-Za-zÀ-ÿ]/g, "").length >= 3 && /[A-Za-zÀ-ÿ]{4,}/.test(l) && l.length <= 40 && l.split(" ").length <= 5);
      // Gibt es eine Firmen-Domain (Web oder E-Mail), muss die Zeile dazu passen; sonst ist es oft Störtext aus Fotos/Logos
      const domTxt = ((f.web || "").replace(/^www\./, "").split(".")[0] + " " + (emailDomain && !WEBMAIL.test(emailDomain) ? emailDomain.split(".")[0] : "")).toLowerCase().replace(/[^a-z ]/g, "");
      const fitsDom = l => l.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").split(/[^a-z]+/).some(w => w.length >= 3 && domTxt.includes(w));
      const personal = (f.web || "").replace(/^www\./, "").split(".")[0].replace(/-/g, "") === (f.vorname + f.nachname).toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z]/g, "") && !!f.nachname;
      const solid = l => l.split(/\s+/).length >= 2 || /[A-Za-zÀ-ÿ]{5,}/.test(l); // einzelnes kurzes Wort wie "SONG" ist meist Störtext
      if (i >= 0 && i <= 3 && (fitsDom(lines[i]) || solid(lines[i])) && (!domTxt.trim() && !(f.email && WEBMAIL.test(emailDomain)) || fitsDom(lines[i])) && !personal) { f.firma = tidy(lines[i]); used.add(i); }
      else if (emailDomain && !WEBMAIL.test(emailDomain)) f.firma = emailDomain.split(".")[0].split(/[-_]/).map(cap).join(" ");
    }

    // Firma mit Web-/E-Mail-Domain abgleichen: "Cura Gr. AG" + cura-group.ch -> "Cura Group AG"
    const dom = (f.web || "").replace(/^www\./, "").split(".")[0] || (emailDomain && !WEBMAIL.test(emailDomain) ? emailDomain.split(".")[0] : "");
    if (f.firma && dom) {
      const toks = dom.split(/[-_]/).filter(t => t.length >= 3);
      const lev = (a, b) => { const m = a.length, n = b.length, d = Array.from({ length: m + 1 }, (_, i) => [i]); for (let j = 1; j <= n; j++) d[0][j] = j; for (let i = 1; i <= m; i++) for (let j = 1; j <= n; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); return d[m][n]; };
      f.firma = f.firma.split(/\s+/).map(w => {
        const core = w.replace(/[^A-Za-zÀ-ÿ]/g, "").toLowerCase(); if (core.length < 2 || LEGAL_FORM.test(w)) return w;
        for (const t of toks) {
          if (core === t) return w;
          if ((t.startsWith(core) && core.length >= 2 && /\.$/.test(w)) || (core.length >= 3 && lev(core, t) <= Math.max(1, Math.floor(t.length / 4)))) {
            return w === w.toUpperCase() ? t.toUpperCase() : t.charAt(0).toUpperCase() + t.slice(1);
          }
        }
        return w;
      }).join(" ");
    }

    // Rest in die Notiz (LinkedIn, Slogans, Rückseite)
    const fold = x => (x || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9@.]/g, "");
    const known = [f.firma, f.vorname + " " + f.nachname, f.vorname + f.nachname, f.funktion, f.abteilung, f.strasse, f.plz + " " + f.ort, f.ort, f.email, f.web, f.mobil, f.telefon, f.fax, f.land].map(fold).filter(Boolean);
    const seenRest = new Set();
    const rest = lines.filter((l, i) => {
      if (used.has(i) || l.length < 3) return false;
      if (!/[A-Za-zÀ-ÿ]{4,}|\d{3,}|@/.test(l)) return false; // Störtext wie "Rad, rod"
      if (!/[a-zäöüéèà]/.test(l) && l.split(/\s+/).length <= 2 && !/\d{3,}|@/.test(l)) return false; // "CREAN", "ARTE 4" aus Fotos
      const k = fold(tidy(l)); if (k.length < 3 || seenRest.has(k)) return false;
      if (known.some(x => x.includes(k) || k.includes(x) && x.length >= 4 && k.length - x.length <= 3)) return false;
      seenRest.add(k); return true;
    });
    if (rest.length) f.notiz = (f.notiz ? f.notiz + "\n" : "") + rest.join("\n").slice(0, 600);
    // Social-Media-Handle (@name ohne Domain) in die Notiz
    const handles = [...new Set((allText.match(/(?:^|[\s(])@([A-Za-z0-9_.]{3,30})(?![A-Za-z0-9_.]*@)(?!\.[a-z]{2,}\b)/g) || []).map(h => "@" + h.replace(/^[\s(]*@/, "")))]
      .filter(h => !(f.email || "").includes(h.slice(1) + ".") && !/\.(ch|com|de|net|org)$/i.test(h));
    if (handles.length) f.notiz = (f.notiz ? f.notiz + "\n" : "") + "Social Media: " + handles.join(", ");
    // GROSSSCHRIFT in Firma/Abteilung lesbar machen ("KANTON AARGAU" -> "Kanton Aargau"), Rechtsformen bleiben
    const unCaps = t => t.split(/(\s+|,\s*)/).map(w => /[a-zäöü]/.test(w) ? w
      : /^(UND|FÜR|FUER|DER|DES|DIE|ET|POUR|DE|DI|PER)$/.test(w) ? w.toLowerCase()
      : /^[A-ZÄÖÜ]{4,}$/.test(w) && !LEGAL_FORM.test(w) ? w.charAt(0) + w.slice(1).toLowerCase() : w).join("");
    if (f.firma && GOV.test(f.firma) && f.firma === f.firma.toUpperCase()) f.firma = unCaps(f.firma);
    if (f.funktion) {
      // "FOUNDER I ENTREPRENEUR": das I ist ein Trennstrich (oben schon ersetzt); "A - B - C" ebenso
      if ((f.funktion.match(/\s[-–]\s/g) || []).length >= 1 && f.funktion.split(/\s[-–]\s/).every(x => /[A-Za-zÀ-ÿ]{3,}/.test(x))) f.funktion = f.funktion.split(/\s[-–]\s/).join(" | ");
      if (f.funktion === f.funktion.toUpperCase()) f.funktion = unCaps(f.funktion);
    }
    if (f.abteilung) f.abteilung = f.abteilung.split(", ").map(a => a === a.toUpperCase() ? unCaps(a) : a).join(", ");
    // Firma mit Grossbuchstaben beginnen ("cura Group AG" -> "Cura Group AG")
    if (/^[a-zäöü]/.test(f.firma) && /[A-Z]/.test(f.firma.slice(1)) || /^[a-zäöü]+$/.test(f.firma)) f.firma = f.firma.charAt(0).toUpperCase() + f.firma.slice(1);
    return f;
  }

  // ---------- QR-Code (vCard, MeCard, Link) ----------
  function parseQR(text) {
    const f = { vorname: "", nachname: "", firma: "", funktion: "", abteilung: "", mobil: "", telefon: "", email: "", web: "", strasse: "", plz: "", ort: "", land: "", fax: "", notiz: "" };
    if (!text) return f;
    const t = String(text).replace(/\r\n?/g, "\n").trim();
    const unesc = v => v.replace(/\\n/gi, "\n").replace(/\\([,;:\\])/g, "$1").trim();
    const splitEsc = (v, sep) => { const out = []; let cur = ""; for (let i = 0; i < v.length; i++) { const c = v[i]; if (c === "\\" && i + 1 < v.length) { cur += c + v[i + 1]; i++; } else if (c === sep) { out.push(cur); cur = ""; } else cur += c; } out.push(cur); return out.map(unesc); };
    const addPhone = (num, type) => {
      if (!num) return; const n = normPhone(num); const ty = (type || "").toLowerCase();
      let k = /fax/.test(ty) ? "fax" : /cell|mobile|iphone/.test(ty) ? "mobil" : /work|voice|main|pref|home/.test(ty) && !isMobile(n) ? "telefon" : isMobile(n) ? "mobil" : "telefon";
      if (f[k]) { if (f[k] === n) return; if (k === "telefon" && !f.mobil && isMobile(n)) k = "mobil"; else { f.notiz += (f.notiz ? "\n" : "") + "Weitere Nummer: " + n; return; } }
      f[k] = n;
    };
    const addWeb = u => { u = u.trim().replace(/^https?:\/\//i, "").replace(/\/$/, ""); if (!u) return; if (/linkedin\.|instagram\.|facebook\.|x\.com|twitter\.|xing\./i.test(u) || f.web) f.notiz += (f.notiz ? "\n" : "") + u; else f.web = u; };
    const setAdr = parts => { // ;;Strasse;Ort;Region;PLZ;Land
      const [, ext, street, city, , zip, country] = parts.concat(["", "", "", "", "", "", ""]);
      if (!f.strasse) f.strasse = [street, ext].filter(Boolean).join(", "); if (!f.ort) f.ort = city || ""; if (!f.plz) f.plz = zip || ""; if (!f.land) f.land = country || "";
    };
    if (/^BEGIN:VCARD/i.test(t)) {
      const lines = t.replace(/\n[ \t]/g, "").split("\n");
      let fn = "";
      for (const line of lines) {
        const i = line.indexOf(":"); if (i < 0) continue;
        const head = line.slice(0, i), val = line.slice(i + 1);
        const [nameRaw, ...params] = head.split(";"); const name = nameRaw.replace(/^item\d+\./i, "").toUpperCase(); const pstr = params.join(";");
        if (name === "N") { const p = splitEsc(val, ";"); f.nachname = p[0] || ""; f.vorname = [p[1], p[2]].filter(Boolean).join(" "); }
        else if (name === "FN") fn = unesc(val);
        else if (name === "ORG") { const p = splitEsc(val, ";").filter(Boolean); f.firma = p[0] || ""; if (p.length > 1) f.abteilung = p.slice(1).join(", "); }
        else if (name === "TITLE" || name === "ROLE") { if (!f.funktion) f.funktion = unesc(val); }
        else if (name === "TEL") addPhone(unesc(val).replace(/^tel:/i, ""), pstr);
        else if (name === "EMAIL") { if (!f.email) f.email = unesc(val).replace(/^mailto:/i, "").toLowerCase(); else f.notiz += (f.notiz ? "\n" : "") + "Weitere E-Mail: " + unesc(val); }
        else if (name === "URL") addWeb(unesc(val));
        else if (name === "ADR") setAdr(splitEsc(val, ";"));
        else if (name === "NOTE") f.notiz += (f.notiz ? "\n" : "") + unesc(val);
      }
      if (!f.vorname && !f.nachname && fn) { const w = fn.split(/\s+/); f.nachname = w.length > 1 ? w.pop() : ""; f.vorname = w.join(" ") || f.nachname; if (f.vorname === f.nachname) f.nachname = ""; }
    } else if (/^MECARD:/i.test(t)) {
      const body = t.slice(7);
      for (const part of splitEsc(body, ";")) {
        const i = part.indexOf(":"); if (i < 0) continue;
        const k = part.slice(0, i).toUpperCase(), v = part.slice(i + 1).trim(); if (!v) continue;
        if (k === "N") { const p = v.split(","); f.nachname = (p[0] || "").trim(); f.vorname = (p[1] || "").trim(); }
        else if (k === "TEL") addPhone(v); else if (k === "EMAIL") { if (!f.email) f.email = v.toLowerCase(); }
        else if (k === "URL") addWeb(v); else if (k === "ORG") f.firma = v; else if (k === "TITLE") f.funktion = v;
        else if (k === "NOTE") f.notiz += (f.notiz ? "\n" : "") + v;
        else if (k === "ADR") { const p = v.split(","); if (p.length >= 7) setAdr(p); else f.strasse = v; }
      }
    } else if (/^(https?:\/\/|www\.)\S+$/i.test(t)) addWeb(t);
    else if (/^mailto:/i.test(t)) f.email = t.slice(7).split("?")[0].toLowerCase();
    else if (/^tel:/i.test(t)) addPhone(t.slice(4));
    else f.notiz = "QR-Code: " + t.slice(0, 500);
    if (f.plz && !f.ort) { const m = f.plz.match(/^(\d{4,5})\s+(.+)$/); if (m) { f.plz = m[1]; f.ort = m[2]; } }
    if (f.land && /^(ch|che|schweiz|switzerland|suisse|svizzera)$/i.test(f.land)) f.land = "Schweiz";
    return f;
  }

  const api = { parse, parseQR, normPhone, isMobile };
  if (typeof module !== "undefined" && module.exports) module.exports = api; else root.KSParse = api;
})(typeof self !== "undefined" ? self : this);

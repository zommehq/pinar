import type { HelpLocale } from "../help-content";

const locale = {
  ui: {
    articlesFound:
      "{count, plural, one {# Artikel gefunden} other {# Artikel gefunden}}",
    articleGuide: "In dieser Anleitung",
    articleNotFound: "Artikel nicht gefunden",
    articleNotFoundDescription: "Dieser Artikel existiert nicht.",
    backToHelp: "Zurück zum Hilfe-Center",
    breadcrumb: "Brotkrumennavigation",
    categories: "Kategorien",
    categoryArticles: "Artikel",
    categoryNotFound: "Kategorie nicht gefunden",
    categoryNotFoundDescription: "Diese Kategorie existiert nicht.",
    clearSearch: "Suche löschen",
    explore: "Entdecken",
    help: "Hilfe",
    helpCategories: "Hilfe-Kategorien",
    helpNavigation: "Hilfe-Navigation",
    homeDescription:
      "Anleitungen auf Basis von Projektdokumentation, Lieferhistorie und tatsächlich implementiertem Verhalten.",
    homeHeading: "Wie können wir helfen?",
    homeMetaDescription:
      "Lerne, visuelles Feedback mit Pinar zu erfassen, zu organisieren, zu teilen und zu prüfen.",
    homeMetaTitle: "Pinar Hilfe-Center",
    minutes: "Min.",
    noArticlesFound: "Keine Artikel gefunden.",
    notFoundDescription:
      "Nutze das Hilfe-Center, um veröffentlichte Anleitungen zu finden.",
    onThisPage: "Auf dieser Seite",
    openScreenshot: "Screenshot in voller Größe öffnen",
    pageTitleSuffix: "Pinar Hilfe",
    popularArticles: "Beliebte Artikel",
    popularDescription:
      "Die meistgenutzten Wege, um ein Review zu starten und abzuschließen.",
    searchLabel: "Hilfe-Center durchsuchen",
    searchPlaceholder: "Aufnahmen, Agenten, Pläne durchsuchen…",
    searchResults: "Suchergebnisse",
    seeAllCategory: "Alle in der Kategorie anzeigen",
    stillNeedContext: "Noch Kontext nötig?",
    visualExample: "Visuelles Beispiel:",
  },
  categories: {
    "getting-started": {
      title: "Erste Schritte",
      description:
        "Pinar installieren, eine erste Aufnahme erstellen und festlegen, wo die Arbeit liegt.",
    },
    captures: {
      title: "Aufnahmen und Pins",
      description:
        "Seiten präzise auswählen, annotieren, sensible Bereiche maskieren und das Ergebnis erneut öffnen.",
    },
    agents: {
      title: "KI-Agenten",
      description:
        "Visuellen Kontext an Coding-Agenten senden und den Review-Kreislauf sicher schließen.",
    },
    workspace: {
      title: "Projekte und Sammlungen",
      description:
        "Aufnahme-Sitzungen organisieren, durchsuchen, verschieben, teilen und prüfen.",
    },
    cloud: {
      title: "Cloud und Pläne",
      description:
        "Konten, Pläne, Credits, Speicher, Aufbewahrung und öffentliches Teilen verstehen.",
    },
    privacy: {
      title: "Datenschutz und Daten",
      description:
        "Erfahren, was Pinar speichert, was es entfernt und welche Kontrolle in deiner Hand bleibt.",
    },
  },
  screenshots: {
    "capture-workspace": {
      alt: "Pinar-Arbeitsbereich mit annotierten Sitzungskarten, Pin-Anzahlen, Projekten, Sammlungen, Suche und Kontosteuerung.",
      caption:
        "Der Arbeitsbereich hält erfasste Seiten, Pin-Anzahlen, Projekte, Sammlungen, Suche und Kontostatus in einer operativen Ansicht zusammen.",
    },
    "capture-toolbar": {
      alt: "Pinar-Aufnahmeleiste mit Steuerelementen zum Abschließen der Sitzung, Prüfen mit Tab und Ausblenden mit Escape.",
      caption:
        "Eine fortlaufende Sitzung folgt der Navigation, behält die Pin-Nummerierung bei und bleibt nach Escape ausgeblendet, bis Pinar ausdrücklich wieder geöffnet wird.",
    },
    "capture-session-review": {
      alt: "Undurchsichtige Pinar-Sitzungsprüfung mit editierbarem Kommentar, ausgewähltem Ziel, DOM-Pfad, Vorschaubild und Entfernen-Steuerung.",
      caption:
        "Tab ersetzt die Aufnahmeleiste durch die Sitzungsprüfung, in der Pins vor dem Abschließen oder Verwerfen bearbeitet und entfernt werden können.",
    },
    "capture-review": {
      alt: "Seite mit Element-Pins, die mit erfasster Struktur und technischen Belegen zur Prüfung bereit sind.",
      caption: "Element-Pins bewahren die erfasste Struktur und technischen Belege, die den Kommentar bei der Übergabe an den Agenten begleiten.",
    },
    "capture-copy-failed": {
      alt: "Pinar meldet, dass die Sitzung nicht abgeschlossen werden konnte, und hält die Pins zur Prüfung und Wiederholung bereit.",
      caption:
        "Ein fehlgeschlagener Abschluss zeigt einen handlungsorientierten Fehler und bewahrt die vollständige Sitzung für Prüfung und erneuten Versuch auf.",
    },
    "capture-full-page": {
      alt: "Pinar-Overlay auf einem langen Dokument, das unter dem ersten Viewport weitergeht, bereit für eine zusammengesetzte Ganzseitenaufnahme.",
      caption:
        "Die Ganzseitenaufnahme scrollt und fügt das Dokument zusammen, damit der kopierte Screenshot Inhalte unterhalb des Falzes enthält.",
    },
    "capture-viewer": {
      alt: "Pinar-Sitzungsviewer mit allen annotierten Screenshots auf einer Pan-und-Zoom-Fläche und allen Pin-Notizen im rechten Bereich.",
      caption:
        "Eine gespeicherte Sitzung öffnet sich unabhängig von der Seitenzahl als ein Eintrag mit allen Bildern und Annotationen.",
    },
    "extension-options": {
      alt: "Pinar-Erweiterungsoptionen auf dem Tab Einstellungen mit lokalem und Remote-Speicher, Sprache und Design.",
      caption:
        "Der Tab Einstellungen vereint Speicherziel, Sprache und Erscheinungsbild der Erweiterung.",
    },
    "extension-preferences": {
      alt: "Pinar-Erweiterungsoptionen auf dem Tab Erfassung mit kompaktem oder vollständigem KI-Kopierdetail und dem Schalter zum Einbeziehen des Screenshots.",
      caption:
        "Erfassung legt kompakte oder vollständige Übergabe fest und ob die nächste Kopie einen Screenshot enthält; Speichern schreibt diese Wahl vor der nächsten Kopie.",
    },
    "help-navigation": {
      alt: "Pinar-Hilfeartikel mit Kategorienavigation, Links zu den anderen Artikeln der Kategorie, strukturierten Abschnitten und Seitennavigation.",
      caption:
        "Hilfeseiten halten Kategorie, benachbarte Abläufe, Artikelabschnitte und Wiederherstellungspfade gemeinsam sichtbar.",
    },
    privacy: {
      alt: "Seite des Pinar-Rechtscenters, die die veröffentlichten Policy-Dokumente zeigt.",
      caption:
        "Das Rechtscenter bündelt die Regeln zu Daten, Aufbewahrung, zulässiger Nutzung, Rückerstattung, Lizenzierung und Unterauftragsverarbeitern an einem auditierbaren Ort.",
    },
    "workspace-table": {
      alt: "Pinar-Arbeitsbereichstabelle mit Suche, Filtern, Pin-Anzahlen, Erstellungsdaten, Paginierung und Zeilenaktionen.",
      caption:
        "Die Tabellenansicht bringt Suche, Filter, Pin-Anzahlen, Daten, Paginierung und Sitzungsaktionen in einen schnell erfassbaren Ablauf.",
    },
    "sign-in-email": {
      alt: "Pinar-Konto-Anmeldebildschirm mit ausgewähltem E-Mail-Code-Ablauf.",
      caption:
        "Registrierte Konten fordern einen kurzlebigen Code per E-Mail an und schließen die Verifizierung in derselben Anmeldeoberfläche ab.",
    },
    pricing: {
      alt: "Pinar-Preisseite mit Vergleich von Free, Pro jährlich, Speicher-Add-ons und KI-Credit-Optionen.",
      caption:
        "Die Preisseite zeigt Planlimits, Abrechnungsrhythmus, Speicher-Add-ons und KI-Credit-Käufe vor dem Checkout.",
    },
    updates: {
      alt: "Pinar-Release-Detail mit Veröffentlichungsdatum, Version, Änderungen und Navigation zum vorherigen und nächsten Release.",
      caption:
        "Veröffentlichte Release Notes machen installiertes Verhalten und operative Änderungen versionsbezogen nachvollziehbar.",
    },
    "capture-shortcuts": {
      alt: "Tab Kurzbefehle der Pinar-Erweiterungsoptionen mit Browserbefehlen und Overlay-Tasten während der Aufnahme.",
      caption:
        "Der Tab Kurzbefehle zeigt Chrome-Tastenkürzel neben den Overlay-Tasten für Pin, Auswahl, Maske, Kopieren und Abbrechen.",
    },
    "capture-types": {
      alt: "Pinar-Overlay mit einem nummerierten Pin auf einer Überschrift und einem ausgewählten Bereich um die Bestellsummenkarte.",
      caption:
        "Element-Pins und freie Regionen können dasselbe Overlay teilen, damit der kopierte Screenshot das DOM-Ziel und die visuelle Gruppierung behält.",
    },
    "capture-pins": {
      alt: "Pinar-Overlay mit drei nummerierten Markern auf einer Überschrift, einer Kunden-E-Mail und einer Zahlungsschaltfläche.",
      caption:
        "Jeder Pin behält eigene Nummer und Kommentar, damit eine Aufnahme mehrere Elemente derselben Seite zeigen kann.",
    },
    "capture-selection": {
      alt: "Pinar-Overlay, das eine Überschrift mit blauem Auswahlrahmen hervorhebt, bevor der Pin bestätigt wird.",
      caption:
        "Die intelligente Auswahl umrandet das Element unter dem Cursor, damit du das DOM mit den Pfeiltasten durchläufst, bevor du pinnst.",
    },
    "capture-masks": {
      alt: "Pinar-Overlay mit einer Privacy-Maske über einer Kunden-E-Mail und einem nummerierten Pin auf der Überschrift.",
      caption:
        "Eine Maske verbirgt sensible Pixel im kopierten Screenshot, ohne die Pin-Kommentare zu entfernen, die die Seite weiter beschreiben.",
    },
    "capture-copied": {
      alt: "Pinar bestätigt, dass die vollständige Aufnahmesitzung erfolgreich kopiert wurde.",
      caption:
        "Ein erfolgreicher Abschluss bestätigt das Ergebnis, schließt das Overlay und legt ein zusammengehöriges Sitzungspaket in die Zwischenablage.",
    },
    "install-pinar": {
      alt: "Tab Einstellungen der Pinar-Erweiterung mit der Schaltfläche Pinar herunterladen neben der Option Lokaler Server.",
      caption:
        "Der Tab Einstellungen bietet den Download der Pinar-Anwendung neben Lokaler Server, damit der Helfer auf diesem Computer startet.",
    },
    "options-local": {
      alt: "Tab Einstellungen der Pinar-Erweiterung mit ausgewähltem Lokaler Server und Captures, die auf diesem Computer bleiben.",
      caption:
        "Lokaler Server hält Verlauf und Screenshots auf diesem Computer und verlangt keine rechtliche Zustimmung zum gehosteten Dienst.",
    },
    "workspace-nested": {
      alt: "Pinar-Arbeitsbereich-Seitenleiste mit einer ausgewählten Sammlung im Projektbaum und den passenden Sitzungskarten.",
      caption:
        "Das Auswählen einer Sammlung filtert den Arbeitsbereich auf diesen Zweig, damit verschachtelte Ordner neben den Sitzungen sichtbar bleiben.",
    },
    "workspace-review": {
      alt: "Pinar-Arbeitsbereichstabelle mit geöffnetem Filter für den Prüfungsstatus über den Sitzungszeilen.",
      caption:
        "Die Tabellenansicht kombiniert Suche mit Prüfungsstatusfiltern, um offene, akzeptierte und wiedereröffnete Pins über Sitzungen zu scannen.",
    },
    "workspace-security": {
      alt: "Projektumschalter des Pinar-Arbeitsbereichs, geöffnet auf dem geschützten Projekt Personal.",
      caption:
        "Der lokale Arbeitsbereich stellt ein geschütztes Projekt Personal und Inbox wieder her, wenn der Verlauf nicht öffnet, statt die App zu blockieren.",
    },
    "legal-retention": {
      alt: "Pinar-Rechtscenter, geöffnet auf dem Dokument zur Datenaufbewahrung.",
      caption:
        "Die Datenaufbewahrungsrichtlinie nennt, wie lange gehostete Captures, Abrechnungsdaten und zugehörige Kontodaten gespeichert werden.",
    },
    "sharing-markdown": {
      alt: "Öffentlicher Pinar-Projektviewer mit der Schaltfläche Markdown kopieren über geteilten Sitzungskarten.",
      caption:
        "Ein nicht gelisteter Projekt- oder Sammlungs-Link lässt jede Person mit der URL das kombinierte Markdown ohne Anmeldung kopieren.",
    },
    "preferences-privacy": {
      alt: "Tab Erfassung der Pinar-Erweiterung mit optionalen Loop-Metriken und zusätzlichen URL-Schlüsseln zum Ausblenden.",
      caption:
        "Datenschutz-Einstellungen fügen extra Query-Schlüssel hinzu, die aus erfassten URLs entfernt werden, und lassen Loop-Metriken aus, bis du zustimmst.",
    },
    "pricing-credits": {
      alt: "Pinar-Preis-Add-on-Karte für 500 KI-Guthaben mit Kauf und zwölfmonatiger Gültigkeit.",
      caption:
        "KI-Guthaben werden als Add-on mit zwölfmonatiger Gültigkeit verkauft, getrennt vom Planspeicher und dem Abrechnungsrhythmus.",
    },
    assistant: {
      alt: "Pinar-Arbeitsbereich mit geöffnetem Assistentenbereich neben den Sitzungskarten, mit einer Frage, der Antwort und einer Vorschlagskarte mit Bestätigen und Ablehnen.",
      caption: "Der Assistent antwortet in einem Seitenbereich und schlägt jede Änderung auf einer Karte vor, sodass sich im Arbeitsbereich nichts ändert, bevor du bestätigst.",
    },
  },
  articles: {
    "install-pinar": {
      title: "Pinar installieren",
      summary: "Installiere die Chrome-Erweiterung und öffne die Pinar-Anwendung auf deinem Computer.",
      sections: [
        {
          heading: "Browsererweiterung",
          paragraphs: [
            "Installiere Pinar aus dem [Chrome Web Store](https://chromewebstore.google.com/detail/pinardev/idpeaokdndjedekacfdfbilcolpholbo).",
          ],
          bullets: [
            "Hefte das Pinar-Symbol im Chrome-Menü für Erweiterungen an, damit es sichtbar bleibt.",
            "Öffne den [Chrome-Web-Store-Eintrag](https://chromewebstore.google.com/detail/pinardev/idpeaokdndjedekacfdfbilcolpholbo), um die offizielle Erweiterung hinzuzufügen.",
          ],
        },
        {
          heading: "Die Pinar-Anwendung",
          paragraphs: [
            "Unter macOS sitzt die Pinar-Anwendung in der Menüleiste. Unter Windows sitzt sie im Infobereich. Öffne die Pinar-Anwendung, um zu erfassen. Unter Linux installierst du mit dem Befehl unten.",
          ],
          bullets: [
            "Aufnahmen bleiben auf diesem Computer. Wähle „Ordner öffnen“, um sie zu sehen.",
            "Unter macOS und Windows hält „Bei Anmeldung starten“ Pinar bereit, nachdem du dich angemeldet hast.",
            "Hat eine Aufnahme kein Bild, öffne Pinar und versuche es erneut.",
          ],
        },
        {
          heading: "Installieren und öffnen",
          paragraphs: [
            "Lade die Pinar-Anwendung über die Links unten herunter, installiere sie und öffne sie.",
            "Wenn Pinar offen ist, wähle „Workspace öffnen“. Zeigt sie „Lokaler Server: Aus“, wähle „Starten“. Kommen eingefügte Aufnahmen nicht mehr an, öffne Pinar erneut.",
          ],
          bullets: [
            "macOS: [lade die Pinar-Anwendung herunter](https://releases.pinar.dev/tray/latest/macos-arm64-Pinar.dmg), öffne das Disk-Image und ziehe sie nach „Programme“.",
            "Windows: [lade die Pinar-Anwendung herunter](https://releases.pinar.dev/tray/latest/win-x64-Pinar-Setup.zip), entpacke sie und führe `Pinar-Setup.exe` neben dem Ordner `.installer` aus. Das Symbol erscheint im Infobereich.",
            "Windows: der erste Start kann „Windows hat Ihren PC geschützt“ zeigen. Wähle „Weitere Informationen“ und dann „Trotzdem ausführen“.",
            "Linux: `curl -fsSL https://pinar.dev/install.sh | sh`",
          ],
        },
        {
          heading: "Die Desktop-App aktualisieren",
          paragraphs: [
            "Das Pinar-Menü sucht eigenständig nach Updates und wenn du „Nach Updates suchen…“ wählst. Eine neuere Version wird im Hintergrund heruntergeladen, während das Menü „Lade {version} herunter…“ zeigt. Wähle „Auf {version} aktualisieren“, um das heruntergeladene Update anzuwenden: Die App öffnet sich in der neuen Version, und der lokale Server startet mit ihr neu. Gibt es nichts Neuere, zeigt das Menü für kurze Zeit „Aktuell“.",
            "Schlägt eine Prüfung fehl, bleibt die App geöffnet, und das Menü zeigt „Update-Prüfung fehlgeschlagen“. Wähle diesen Eintrag, um die Prüfung erneut auszuführen. Lies, was jede Version ändert, auf der „Neuigkeiten“-Seite der Website, oder öffne den „Neuigkeiten“-Link in Einstellungen → Info, der neben der Version deiner laufenden Build sitzt.",
          ],
          bullets: [
            "Eine fehlgeschlagene Prüfung blockiert nur das Update selbst: Die laufende Version, deine Aufnahmen und der lokale Server weiterarbeiten.",
            "Die Desktop-App prüft beim Start nach Updates, daher zeigt das Menü in der Regel das Ergebnis, ohne dass du es anfragen musst.",
          ],
        },
        {
          heading: "Agenten-Sitzungshooks",
          paragraphs: [
            "Jeder unterstützte Agent registriert einen Pinar-Sitzungshook. Wenn du eine Sitzung in Claude Code, Codex, Cursor, Grok, Antigravity, Pi oder OMP öffnest, öffnet der Hook Pinar und stellt sicher, dass der lokale Server läuft, bevor der Agent mit der Arbeit beginnt.",
            "Die Pinar-Desktop-App registriert diese Hooks beim Start, und die Installationsprogramme für die Befehlszeile registrieren sie, während sie den Helfer installieren, sodass pro Agent nichts eingerichtet werden muss. Siehe [Pinar installieren](/help/getting-started/install-pinar).",
          ],
          bullets: [
            "Der Hook öffnet nur die App oder startet den lokalen Server. Er liest nicht deine Dateien und ändert nichts daran, was der Agent tut.",
            "Ein erneutes Ausführen des Installationsprogramms oder ein Neustart der Desktop-App registriert die Hooks erneut, wenn du sie gelöscht oder die Agenten gewechselt hast.",
          ],
        },
        {
          heading: "Installation über die Befehlszeile auf Linux und Windows",
          paragraphs: [
            "Auf Linux und Windows kannst du den Pinar-Helfer stattdessen per Befehlszeile installieren. Der Einzeilen-Installer lädt den Helfer in einen Ordner deines Benutzerkontos herunter, fügt diesen Ordner deinem PATH hinzu und registriert die Agenten-Sitzungshooks, sodass eine neue Terminal-Sitzung den Helfer sofort findet.",
            "Der Helfer ist derselbe lokale Pinar-Dienst, den die Desktop-App ausführt: Er speichert die Aufnahmen auf diesem Computer und stellt den lokalen Workspace und den Viewer bereit. Siehe [Pinar installieren](/help/getting-started/install-pinar).",
          ],
          bullets: [
            "Nutze die Befehlszeile auf Maschinen ohne Desktop-App oder wenn du Pinar aus einer Remote-Terminal-Sitzung verwaltest.",
            "Die Installation sowohl der Desktop-App als auch des Helfers für die Befehlszeile ist sicher: Sie verwenden denselben lokalen Dienst und dieselben Aufnahmen.",
          ],
        },
      ],
    },
    "first-capture": {
      title: "Die erste Aufnahme erstellen",
      summary:
        "Elemente auf einer oder mehreren Seiten anheften, die fortlaufende Sitzung prüfen und ein zusammengehöriges Paket abschließen.",
      sections: [
        {
          heading: "Eine fortlaufende Sitzung aufbauen",
          paragraphs: [
            "Öffne Pinar, klicke ein Element an oder ziehe einen freien Bereich auf, schreibe den Kommentar und drücke `Enter`. Der erste Pin startet eine Sitzung. Jeder Pin erfasst sofort seinen eigenen Screenshot, und du kannst vor dem Abschluss zu weiteren Seiten navigieren.",
          ],
          bullets: [
            "Die Pin-Nummerierung läuft auf allen Seiten derselben Sitzung weiter.",
            "`Shift+Enter` fügt einen Zeilenumbruch ein. `Escape` schließt einen Entwurf oder blendet die Leiste aus, wenn kein Entwurf offen ist.",
            "Nach dem Ausblenden bleibt die Leiste bei der Navigation verborgen, bis du die Erweiterung oder ihren Kurzbefehl erneut aufrufst.",
            "Das Neuladen des annotierten Tabs beendet die Sitzung nicht; wenn der Tab erneut fertig geladen ist, stellt Pinar die laufende Sitzung und ihre Pins wieder her.",
          ],
        },
        {
          heading: "Vor dem Abschluss prüfen",
          paragraphs: [
            "Drücke `Tab`, um die Leiste durch die Sitzungsprüfung zu ersetzen. Bearbeite Kommentare, prüfe Element oder Bereich, Seitentitel, DOM-Pfad und Vorschaubild oder entferne einen Pin mit X. `Tab` kehrt zur Aufnahme zurück.",
          ],
          bullets: [
            "Die Prüfung stellt den normalen Seitenzeiger wieder her und erhält nicht allein durch `Tab` den Fokus.",
            "Im Kommentarfeld behält `Tab` die normale Tastaturnavigation bei.",
          ],
        },
        {
          heading: "Sitzung abschließen oder abbrechen",
          paragraphs: [
            "Nutze unter macOS `Command+Enter` oder unter Windows und Linux `Alt+Enter`, oder die Schaltfläche Sitzung abschließen, um die vollständige Sitzung abzuschließen. Was kopiert wird, richtet sich nach der Option Beim Abschließen: Prompt kopiert den Übergabetext der Sitzung, Link kopiert nur den Sitzungslink und Aus schließt ab, ohne zu kopieren. Pinar bestätigt den Erfolg sichtbar. Bei einem Fehler bleibt die Sitzung zur Prüfung und Wiederholung erhalten. Sitzung verwerfen beendet sie ohne Kopie. In Pinar Cloud ist der Link privat: Er lässt sich nur mit authentifiziertem Zugriff (API-Key oder MCP) oder bei ausdrücklicher Freigabe öffnen.",
            "Behandle den Inhalt der Zwischenablage als Einheit: lesbare Anweisungen, eine optionale Viewer-URL und je Seite einen abgegrenzten pinar-visual-context-Block. Jeder Block enthält seinen eigenen Screenshot sowie `captureId`, `pinId`, Seiten-URL und Locator-Daten. Nummerierte Badges sind Annotations-Overlays. Schreibe `captureId` und `pinId` nicht um.",
          ],
          bullets: [
            "Eine Sitzung ohne gespeicherte Pins kann nicht abgeschlossen werden.",
            "Lokaler und Cloud-Speicher verwenden dasselbe fortlaufende Sitzungsverhalten.",
            "Lass Pinar bei lokalem Speicher laufen, damit Screenshots und Viewer verfügbar bleiben.",
          ],
        },
      ],
    },
    "local-or-cloud": {
      title: "Lokalen oder Cloud-Speicher wählen",
      summary:
        "Nutze den lokalen Workspace offline oder verbinde ein Konto für verwalteten Cloud-Speicher und Freigaben.",
      sections: [
        {
          heading: "Lokal",
          paragraphs: [
            "Der lokale Modus behält Verlauf und Screenshots auf diesem Computer. Der lokale Workspace bleibt ohne Konto verfügbar.",
          ],
        },
        {
          heading: "Cloud",
          paragraphs: [
            "Wenn das angemeldete Konto im aktuellen Angebot berechtigt ist, bietet der Cloud-Modus Remote-Zugriff auf den Workspace, verwaltete Aufbewahrung, Abrechnung und unlisted Freigabelinks. Die lokale App und ein selbst gehosteter Server bleiben kostenlos. In Pinar Cloud bleibt die Sprachtranskription ein Pro-Vorteil und gehört nicht zu einer Evaluierung; die lokale App kann Sprache mit deinem eigenen KI-Endpunkt transkribieren. Du akzeptierst die aktuellen Richtlinien, bevor etwas remote gespeichert wird.",
          ],
          bullets: [
            "In den Erweiterungsoptionen steuert „Anmerkungsverlauf speichern“ (im Cloud-Modus sichtbar, wenn du angemeldet bist), ob die Sitzung auf dem Pinar-Cloud-Server gespeichert wird, damit Viewer, erneutes Öffnen und Prüfung weiter funktionieren. Lokale Aufnahmen bleiben immer auf diesem Gerät.",
          ],
        },
        {
          heading: "Wie lokale und Cloud-Sitzungen wirklich geöffnet werden",
          paragraphs: [
            "Der lokale Verlauf beginnt mit einem geschützten Projekt „Personal“ und einer geschützten Collection „Inbox“, die du nicht wie gewöhnliche Ordner verschachteln oder löschen kannst. Aufnahmen bleiben auf diesem Computer, und du kannst sie im lokalen Workspace öffnen.",
            "Cloud-Speicher beginnt nach Annahme der aktuellen „Bedingungen“, „Datenschutz“ und „Zulässige Nutzung“ sowie Bestätigung eines E-Mail-Codes. „Free“- und Pro-Konten nutzen dieselbe Anmeldung. Freigabelinks bleiben für alle mit der nicht gelisteten URL lesbar.",
          ],
          bullets: [
            "Der lokale Workspace bleibt auf diesem Computer und braucht kein Cloud-Konto.",
            "Wenn der lokale Verlauf seinen üblichen Speicher nicht öffnen kann, stellt Pinar einen nutzbaren Katalog wieder her, statt abzustürzen.",
            "Cloud-Freigabelinks brauchen keine Workspace-Sitzung: Jede Person mit der unlisted URL kann das Markdown oder das Bild lesen.",
          ],
        },
        {
          heading: "Wie sich die lokalen und Cloud-Oberflächen unterscheiden",
          paragraphs: [
            "Die selben Seiten verhalten sich je nach Speicher anders. In der lokalen App öffnen sich der Sitzungsviewer, die Projekt-, Collection- und Charge-Seiten und das Markdown auf diesem Computer ohne Anmeldung. In Pinar Cloud bleiben diese Seiten privat, bis du einen Share veröffentlichst: Das private Markdown öffnet nur mit deinem Konto oder einem autorisierten Schlüssel.",
            "In der lokalen App öffnen sich die Plans- und Anmeldeseiten auf pinar.dev, statt auf diesem Computer zu laden.",
          ],
          bullets: [
            "Der lokale Viewer zeigt keine Ausführungsergebnisse von Agents. Er zeigt die an Pins gespeicherten Kommentare, auch die, die Agents über MCP hinzufügen. Pinar Cloud zeigt zusätzlich die Ausführungsergebnisse von Agents im Review-Thread.",
            "Die Share-Steuerungen im Viewer — ein Share veröffentlichen, dessen Link kopieren und ihn widerrufen — werden nur in Pinar Cloud angeboten.",
            "Die „Ausformulierte Schritte erzeugen“-Aktion im Viewer wird nur in Pinar Cloud angeboten.",
          ],
        },
      ],
    },
    "shortcuts-and-navigation": {
      title: "Tastenkürzel",
      summary:
        "Erfassen, durch das DOM bewegen, Inhalte maskieren und kopieren, ohne die Tastatur zu verlassen.",
      sections: [
        {
          heading: "Während des Captures",
          paragraphs: [
            "Pinar fängt nur die aktiven Capture-Tastenkürzel ab, damit die Host-Seite denselben Tastendruck nicht erhält.",
          ],
          bullets: [
            "`Enter` setzt einen Pin auf das Element unter dem Zeiger; `Arrow Up` wählt das Elternelement, `Arrow Down` kehrt zu einem Kind zurück.",
            "`M` schaltet das Zeichnen der Privacy-Maske um. `Escape` bricht einen Entwurf oder eine Maske ab; ohne Entwurf werden Pins gelöscht und die Symbolleiste ausgeblendet.",
            "`R` schaltet das Live-Overlay zwischen nur nummerierten Pins und Pins mit ihren Regionen um. Der kopierte Screenshot enthält immer beides.",
            "`Command+Enter` / `Alt+Enter` schließt die Sitzung ab und kopiert gemäß der Option Beim Abschließen.",
            "`Alt+Shift+P` blendet die Toolbar ein oder aus, ohne die Sitzung abzubrechen, und lässt sich unter `chrome://extensions/shortcuts` neu belegen. Browser-Kurzbefehle bleiben auf `chrome://`-Seiten, im Chrome Web Store und vor der Injektion des Overlays wirkungslos.",
            "`G` startet die Aufzeichnung der Schritte, die du auf der Seite ausführst. Öffne Pinar erneut, pinne das Ergebnis und kopiere mit `Command+Enter` / `Alt+Enter`, um die Schritte anzuhängen; ein erneutes `G` verwirft die Aufzeichnung.",
          ],
        },
        {
          heading: "Browser-Befehle und das Toolbar-Symbol",
          paragraphs: [
            "Die Erweiterung registriert drei Browser-Befehle mit Standard-Shortcuts: `Alt+Shift+P` blendet die Pinar-Toolbar ein oder aus, `Alt+Shift+O` öffnet den Pinar-Workspace in einem neuen Tab, und `Alt+Shift+X` schließt die Sitzung ohne Kopie. Ein Klick auf das Erweiterungssymbol macht dasselbe wie `Alt+Shift+P` auf dem aktuellen Tab.",
            "Das Kontextmenü des Symbols bietet drei Einträge: „Panel öffnen“, „Sitzung abschließen“ und „Sitzung abbrechen“. Die zwei Sitzungseinträge funktionieren nur, während eine Sitzung aktiv ist. Während einer laufenden Sitzung zeigt das Symbol-Badge „on“ bis der erste Pin gespeichert ist, und danach die Pin-Anzahl.",
          ],
          bullets: [
            "Die Zuweisungen lassen sich auf der Chrome-Seite für Erweiterungsshorthcuts ändern; der Tab Kurzbefehle der Erweiterungsoptionen listet jeden Browser-Befehl mit seiner aktuellen Zuweisung auf und öffnet diese Seite, neben den festen Overlay-Tasten.",
          ],
        },
        {
          heading: "Fokuslastige Seiten",
          paragraphs: [
            "Auf Seiten mit aggressiven Focus-Traps versucht Pinar begrenzt oft, den Kommentar-Composer zu fokussieren, und hört dann auf, statt den Tab einzufrieren. Klicke direkt in den Composer, wenn die Seite den Fokus weiter stiehlt.",
          ],
        },
        {
          heading: "Details zu Overlay, Symbol und DOM-Durchlauf",
          paragraphs: [
            "Capture-Tastenkürzel gelten nur, solange das Overlay aktiv ist. Das Erweiterungssymbol schaltet dieses Overlay um; Pins werden nicht gelöscht. Zeigst du ohne offenen Entwurf auf die Symbolleiste, wird sie pass-through, sodass du die Seite darunter weiter anklicken oder ziehen kannst. `Shift+Enter` fügt im Composer einen Zeilenumbruch ein, und Tastenkürzel der Host-Seite, die dort getippt werden, verlassen das Kommentarfeld nicht.",
            "`Arrow Up` geht zum Elternelement und merkt sich das verlassene Kind, sodass `Arrow Down` zu diesem gemerkten Knoten zurückkehrt, wenn er noch ein Kind ist; sonst wird das erste Kind verwendet. Im Maskenmodus ziehst du einen Bereich, um ihn auszublenden, und klickst auf eine vorhandene Maske, um sie wiederherzustellen. Tastatur-Scrolling funktioniert weiterhin im Dokument, aber auf fokussierte Seitensteuerungen gerichtete Tasten werden blockiert, damit sie keine Schaltflächen auslösen oder in das Host-Formular schreiben.",
          ],
          bullets: [
            "`Command+Enter` / `Alt+Enter` speichert einen offenen Entwurf und schließt anschließend ab; ohne Kommentar erscheint „Zuerst einen Kommentar schreiben“, statt einen leeren Pin zu senden.",
            "Nach `Escape` oder dem Kopieren behält Pinar diese physische Taste bis keyup, damit die Host-Seite denselben Tastendruck nicht als eigenes Abbrechen oder Absenden wertet.",
            "Ein Bereichs-Pin startet erst, wenn sich der Zeiger etwa sechs Pixel bewegt; ein kürzerer Klick setzt weiterhin einen Pin auf das Element unter dem Zeiger, statt ein Freiform-Rechteck zu öffnen.",
          ],
        },
      ],
    },
    "capture-types": {
      title: "Element-, Bereichs-, Ganzseiten- und iframe-Captures",
      summary:
        "Wähle den kleinsten Capture-Modus, der den Kontext für die prüfende Person noch erhält.",
      sections: [
        {
          heading: "Auswahlmodi",
          paragraphs: [
            "Ein Element-Capture speichert einen robusten DOM-Fingerprint und die genaue Box. Ein Bereichs-Capture erfasst ein Freiform-Rechteck, wenn kein einzelnes Element das Feedback darstellt. Ein Ganzseiten-Capture scrollt und fügt das Dokument zusammen. Ein iframe-Capture erhält Frame-Grenzen und Offsets.",
          ],
          bullets: [
            "Bevorzuge ein Element, wenn der Agent die Code-Zuordnung präzise erkennen muss.",
            "Bevorzuge einen Bereich für visuelle Beziehungen über mehrere Elemente.",
          ],
        },
        {
          heading: "Klicken, Ziehen und Frame-Zielwahl",
          paragraphs: [
            "Klicke auf einen Knoten oder drücke `Enter` auf der aktuellen Umrandung, um einen Element-Pin zu öffnen. Ziehe ein Rechteck von mindestens sechs Pixeln, um stattdessen einen Bereichs-Pin zu öffnen. Der erste Druck auf ein iframe- oder frame-Element wird ignoriert, damit das Dokument in diesem Frame die Auswahl übernehmen kann.",
            "Element-Pins speichern einen Fingerprint, einen Selektor und einen DOM-Pfad, der Vorfahren-Frames mit einem Frame-Grenz-Trennzeichen verbindet. Bereichs-Pins speichern das Rechteck und eine Pixelgrößen-Beschriftung ohne Locator. Der kopierte Screenshot kachelt weiterhin um die Vereinigung aller Pins, einschließlich Pins in Kind-Frames.",
          ],
          bullets: [
            "Die Capture-Symbolleiste bleibt im Top-Frame; Kind-Frames zeigen nur Markierungen und den Kommentar-Composer.",
            "Antwortet ein Eltern-Frame nicht mit seinem Pfad, behält der Pin nur den inneren Dokumentpfad.",
            "fixed- oder sticky-Elemente werden als viewport-anchored markiert, damit das erneute Öffnen sie nicht als mit dem Dokument gescrollte Boxen behandelt.",
          ],
        },
      ],
    },
    "pins-and-comments": {
      title: "Pins, Kommentare und Farben",
      summary:
        "Nutze nummerierte Pins als stabile Verweise zwischen Screenshot, Text und strukturiertem Kontext.",
      sections: [
        {
          heading: "Ein gemeinsames Capture",
          paragraphs: [
            "Jedes nummerierte Badge auf dem Screenshot gehört zu einem Kommentar und einem Pin-Datensatz. Die rotierende Farbpalette trennt nahe Markierungen, ohne ihre Identität zu ändern.",
          ],
        },
        {
          heading: "Die Zuordnung beibehalten",
          paragraphs: [
            "Schreibe `captureId` oder `pinId` nicht um, wenn du das Bundle an ein anderes Tool übergibst. Diese Felder lassen Workspace, Viewer, Agent-Ergebnis und Review-Verlauf auf dasselbe Capture verweisen.",
          ],
        },
        {
          heading: "Wie Nummern und Identitäten vergeben werden",
          paragraphs: [
            "Ein Pin wird nur gespeichert, wenn der Kommentar getrimmt und nicht leer ist. Neue Pins erhalten eine UUID, eine 1-basierte Nummer aus ihrer Reihenfolge im Capture und eine Farbe aus der Elf-Felder-Palette an dieser Nummer. Nahe Badges unterscheiden sich daher optisch, ohne die behaltene Identität zu ändern.",
            "Der strukturierte Kontext übernimmt `pinId` aus dem vorhandenen `pinId` oder id. Fehlen diese Felder, erzeugt der Parser `captureId`:pN aus der Capture-Identität und der Pin-Nummer. Nachgelagerte Tools können dann auf denselben Screenshot, Kommentar und dieselbe Review-Zeile zeigen.",
          ],
          bullets: [
            "Ein leerer Composer lässt sich nicht kopieren; der Fokus bleibt auf dem Feld, bis ein Kommentar existiert.",
            "Beim Zeigen auf eine Markierung siehst du Nummer, Kommentar und aktuelle Locator-Konfidenz auf der Live-Seite.",
            "Das Bearbeiten eines vorhandenen Pins aktualisiert nur den Kommentar; die gespeicherte id bleibt unverändert.",
          ],
        },
        {
          heading: "Struktur und technische Belege",
          paragraphs: [
            "Jeder Element-Pin speichert außerdem einen Snapshot dessen, worauf er zeigt: den HTML-Baum des Elements, die berechneten Stile, die von den Browser-Standardwerten abweichen, die verwendeten Schriften und Symbole sowie Eltern- und Geschwisterelemente. Die Vorschau zeigt die mit dem Pin gespeicherten Locator und Belege, während der vollständige Snapshot in der gespeicherten Aufnahme und dem vollständigen Handoff-Paket bleibt. Große Elemente werden gekürzt, um innerhalb der Capture-Grenze zu bleiben, und das Sitzungs-Markdown weist darauf mit einer gekürzten Knotenanzahl hin.",
            "„Technische Belege“ listet Fakten auf, die die Erweiterung während des Pinnens auf der Seite beobachtet hat: Konsolenfehler, fehlgeschlagene Anfragen und die Umgebung (Browser, Viewport, Sprache). Jeder Eintrag ist als „Nach Interaktion“ eingestuft, wenn er nach deinem letzten Klick oder Tastendruck aufgetreten ist, oder als „Gleiche Seite“, wenn er nur dieselbe Seite teilt. Nichts wird abgeleitet und kein KI-Credit verbraucht; entferne einen Eintrag vor dem Teilen, wenn er nichts damit zu tun hat.",
          ],
          bullets: [
            "Bereichs-Pins haben keine Struktur; verwende einen Element-Pin, wenn der Agent DOM-Kontext und robuste Locator benötigt.",
            "Der Standard-Kompakt-Prompt behält die Locator, den Kommentar und die kompakten Belege; der Element-Snapshot reist mit dem pinar-visual-context-Block des vollständigen Pakets und dem Sitzungs-Markdown und steht über den Kontext-Link zur Verfügung.",
          ],
        },
        {
          heading: "Notiz und Kommentare im Viewer bearbeiten",
          paragraphs: [
            "Die Pin-Diskussion im Viewer bietet die Original-Notiz und die gespeicherten Thread-Kommentare zur Bearbeitung an. Die Regeln unterscheiden sich zwischen dem lokalen Workspace und Pinar Cloud.",
            "Der lokale Workspace hat kein Login, daher können im Viewer jede Notiz und jeder gespeicherte Kommentar bearbeitet werden. In Pinar Cloud bearbeitet der Sitzungsinhaber die Notiz, und einen menschlichen Kommentar kann nur seine Verfasserin oder sein Verfasser bearbeiten. Agenten-Kommentare sind im Viewer nie bearbeitbar.",
          ],
          bullets: [
            "Eine Bearbeitung überschreibt den gespeicherten Text und behält die Identität, die Urheberschaft und den Zeitstempel der Nachricht.",
          ],
        },
      ],
    },
    "full-page-capture": {
      title: "Eine ganze Seite erfassen",
      summary:
        "Erzeuge einen langen Screenshot, während Pinar Scrollen, Skalierung und wiederholte fixed Inhalte steuert.",
      sections: [
        {
          heading: "So funktioniert das Zusammensetzen",
          paragraphs: [
            "Pinar plant Viewport-Frames, scrollt durch das Dokument, unterdrückt vorübergehend wiederholte sticky- oder fixed-Elemente, rendert mit dem device pixel ratio und stellt die Seite danach wieder her.",
          ],
        },
        {
          heading: "Wenn das Ergebnis abweicht",
          paragraphs: [
            "Lazy-loaded Inhalte, animierte Layouts, Cross-Origin-Frames und Seiten, die sich beim Scrollen ändern, können Lücken oder unaufgelöste Bereiche erzeugen. Lass die Seite zur Ruhe kommen, versuche es erneut oder erfasse den betroffenen Bereich separat.",
          ],
        },
        {
          heading: "Viewport-Kacheln und Layout-Wiederherstellung",
          paragraphs: [
            "Pinar plant Scrollpositionen aus der Vereinigung der Pin-Grenzen plus padding, erfasst dann jede viewport-hohe PNG-Kachel über die Tab-Screenshot-API. Spätere Kacheln warten kurz, damit die Seite zeichnen kann, und die zusammengesetzte Canvas nutzt das device pixel ratio, ermittelt aus der ersten Kachelbreite im Verhältnis zum CSS-Viewport.",
            "Vor der ersten Kachel werden sticky- und fixed-Knoten umgeschrieben, damit sie nicht auf jedem Frame wiederholt werden. Originale Inline-Styles und die Scrollposition werden auch bei fehlgeschlagener Zusammensetzung wiederhergestellt. Pin- und Masken-Koordinaten werden vor dem Zuschneiden des Bildes zum Capture-Ursprung verschoben.",
          ],
          bullets: [
            "fixed-Knoten werden am gemessenen Kasten absolut positioniert, transforms werden gelöscht, damit der Screenshot sie nicht doppelt versetzt.",
            "sticky-Knoten werden für die Dauer des Capture-Durchlaufs relativ positioniert.",
            "Das Kachel-Scrolling nutzt instant scroll-behavior, damit das Dokument zwischen Frames nicht animiert.",
          ],
        },
      ],
    },
    "smart-selection": {
      title: "Intelligente Selektoren und DOM-Auswahl",
      summary:
        "Verstehe, wie ein Pin ein Element erkennt, während du eine veränderliche Seite annotierst.",
      sections: [
        {
          heading: "Robuste Fingerprints",
          paragraphs: [
            "Ein Element-Pin kombiniert stabilen Selektor, DOM-Pfad, Tag, ID, Namen, Test-ID, Rolle, Klassen, Text, Beschriftung und Geometrie, statt nur einem fragilen Pfad zu vertrauen.",
          ],
        },
        {
          heading: "Konfidenz auf der aktiven Seite",
          paragraphs: [
            "Solange das Annotations-Overlay geöffnet ist, bewertet Pinar Selektor und Struktur erneut, damit Marker verschobenen Elementen folgen.",
          ],
          bullets: [
            "Offensichtlich generierte Klassennamen werden aus dem Fingerprint entfernt.",
            "Nicht lesbare Cross-Origin-Frames bleiben unaufgelöst, statt erraten zu werden.",
            "Eindeutige IDs und Test-IDs haben Vorrang, wenn sie genau ein Element bestimmen.",
            "Ein struktureller DOM-Pfad wird gespeichert, wenn kein stabiles Attribut eindeutig ist.",
            "Bereichs-Pins verwenden ihre Geometrie und geben nicht vor, ein DOM-Element zu bestimmen.",
          ],
        },
      ],
    },
    "privacy-masks": {
      title: "Sensible Bereiche maskieren",
      summary:
        "Visuelle Bereiche schwärzen, bevor der Screenshot serialisiert oder hochgeladen wird.",
      sections: [
        {
          heading: "Eine Maske zeichnen",
          paragraphs: [
            "Drücke M, während der Capture-Modus aktiv ist, und ziehe dann über den sensiblen Bereich. Benutzermasken werden vor dem Speichern auf das aufgenommene Bild angewendet; entferne eine irrtümliche Maske vor dem Kopieren.",
          ],
        },
        {
          heading: "Masken ergänzen die Schwärzung",
          paragraphs: [
            "Die automatische Bereinigung behandelt bekannte sensible DOM-Felder und URL-Teile. Manuelle Masken decken visuelle Inhalte ab, die Software nicht zuverlässig klassifizieren kann, etwa Diagramme, Avatare oder canvas-gerenderte Daten.",
          ],
        },
        {
          heading: "Wie Masken ins gespeicherte Bild gelangen",
          paragraphs: [
            "Das Zeichnen von Masken ist nicht verfügbar, solange ein Kommentarentwurf offen ist. Ein gültiges Ziehen speichert eine Benutzermaske in Dokumentkoordinaten, sodass sie dem Seiten-Scroll folgt, und ein Klick auf dieses Overlay entfernt sie. Automatische Feldboxen aus dem Privacy-Scan werden vor dem Kopieren mit diesen Benutzerrechtecken kombiniert.",
            "Die kombinierten Regionen reisen mit der Capture-Nachricht, damit sie vor Zwischenablage oder Speicherung auf den Screenshot gezeichnet werden. Eine separate Bereinigung schwärzt weiterhin bekannte Geheimnisse in URLs, Feldwerten und Pin-Text; Masken decken Pixel ab, die diese Zeichenkettenregeln nicht klassifizieren können.",
          ],
          bullets: [
            "Benutzermasken verwenden eine eindeutige id und eine manuelle Kategorie, damit sie unabhängig von automatischen Boxen gelöscht werden können.",
            "Automatische Feldmasken werden verworfen statt gelöscht, damit spätere Scans das zugrunde liegende Feld weiterhin melden können.",
            "`Escape` beendet das Maskenzeichnen, ohne die bereits auf der Seite platzierten Pins zu verwerfen.",
          ],
        },
      ],
    },
    "copy-and-view": {
      title: "Eine Sitzung kopieren und ansehen",
      summary:
        "Alle Screenshots und Annotationen einer gespeicherten Sitzung in einem Workspace-Eintrag prüfen.",
      sections: [
        {
          heading: "Viewer-Steuerung",
          paragraphs: [
            "Der Sitzungsviewer unterstützt Verschieben, am Zeiger verankerten Mausrad-Zoom, Doppelklick-Zoom und Steuerung von 50 % bis 800 %. Ein gewählter Pin öffnet einen Detail-Dialog mit dem Kommentar-Thread und einer Vorschau, die das gespeicherte Pin-Markdown und die erfassten technischen Belege darstellt.",
          ],
          bullets: [
            "Öffne den Screenshot der Aufnahme in einem neuen Tab aus dem Pin-Dialog, oder kopiere das Sitzungs-Markdown aus dem Viewer.",
            "Nutze den Link zur Originalseite, um die aktuelle Website separat zu prüfen.",
            "Die Vorschau zeigt das gespeicherte Pin-Markdown; der Abschnitt mit den technischen Belegen erscheint nur, wenn die Aufnahme Belege gespeichert hat.",
            "Eine gruppierte Sitzung hält alle erfassten Screenshots auf derselben Pan-und-Zoom-Fläche.",
            "Der Link zur Originalseite öffnet separat, ohne die gespeicherte Sitzung zu verändern.",
          ],
        },
        {
          heading: "Aus dem Viewer kopieren",
          paragraphs: [
            "Prompt kopieren schreibt das zusammengehörige Markdown-Paket der vollständigen gruppierten Sitzung. Prompt *.md öffnen öffnet das öffentliche Markdown, wenn Teilen verfügbar ist.",
          ],
        },
      ],
    },
    "send-to-agent": {
      title: "Visuellen Kontext an einen Agenten senden",
      summary:
        "Füge das vollständige Pinar-Bundle ein, damit der Agent Kommentar, Ziel, Geometrie und das geteilte Bild zusammen sieht.",
      sections: [
        {
          heading: "Was einzufügen ist",
          paragraphs: [
            "Pinar schreibt reines Markdown und HTML in die Zwischenablage. Der Text enthält lesbare Annotationen plus einen abgegrenzten pinar-visual-context-JSON-Block. Füge beides als eine Einheit ein; der strukturierte Block ist die maschinenlesbare Quelle der Wahrheit.",
          ],
        },
        {
          heading: "Screenshot und Warnungen",
          paragraphs: [
            "Wenn das Bundle einen absoluten Screenshot-Pfad auflistet, sollte der lokale Agent dieses einzelne Bild öffnen; nummerierte Badges sind Overlays. Warnungen wie `screenshot_missing`, `helper_unavailable` oder `viewer_unavailable` beschreiben eine eingeschränkte Zustellung, machen die Kommentare und den DOM-Kontext jedoch nicht ungültig.",
          ],
        },
        {
          heading: "Wie das kopierte Bundle an einen Agenten geliefert wird",
          paragraphs: [
            "Die Chrome-Erweiterung tippt niemals in den Agent-Composer. Im Prompt-Modus füge die Zwischenablage nach `Command+Enter` / `Alt+Enter` selbst in Cursor, Claude, Codex oder Grok ein. Der Text beginnt damit, dass die Pin-Notizen eine Änderung oder eine Erklärung erbitten können, und Selektor und DOM-Pfad als ergänzende Locator zu behandeln, gefolgt von einem abgegrenzten pinar-visual-context-JSON-Block. Wenn eine Viewer-URL enthalten ist, rufe sie nur ab, wenn diese Details nicht ausreichen. Im Link-Modus erhält der Agent nur den Sitzungslink und braucht Zugriff auf diese `.md` (Pinar-Cloud-Links sind privat und erfordern API-Key oder MCP); Aus speichert nur.",
            "Behandle `captureId` und `pinId` als Identität, nicht als Labels zum Umschreiben. Visual Context kodiert derzeit schemaVersion 1; parseVisualCapture lehnt eine fehlende `captureId` und jede schemaVersion außer 1 oder dem Legacy-Wert 0 ab. Folge nur dem, was die Pins beschreiben. Wenn die Person nichts eingefügt hat, bitte sie, erneut aus Pinar zu kopieren, statt Pins aus dem Gedächtnis zu rekonstruieren.",
          ],
          bullets: [
            "Füge die gesamte Zwischenablage in den Agenten ein; tippe Kommentare nicht ab und erfinde keine neue `captureId`.",
            "Bestätige, dass der eingefügte Text noch einen geschlossenen pinar-visual-context-Fence enthält, bevor du Code bearbeitest.",
            "Wenn nichts eingefügt wurde, bitte um `Command+Enter` / `Alt+Enter` in Pinar und folge nur den Pin-Notizen.",
          ],
        },
        {
          heading: "Einen Agenten mit Pinar über MCP arbeiten lassen",
          paragraphs: [
            "Pinar stellt seine gespeicherten Sitzungen außerdem über das Model Context Protocol bereit. Ein MCP-Client kann Projekte, Collections, Chargen, Sitzungen, Pins und Pin-Kommentare auflisten und sie anlegen, kommentieren, umbenennen, verschieben, neu anordnen oder löschen.",
            "Der lokale Pinar-Dienst bietet MCP auf deinem eigenen Rechner an, ohne Konto, Login oder API-Schlüssel. Pinar Cloud verlangt einen API-Schlüssel mit den nötigen Scopes, und der Ressourcenumfang des Schlüssels begrenzt, was der Agent lesen, kommentieren oder ändern kann.",
            "Siehe [Visuellen Kontext an einen Agenten senden](/help/agents/send-to-agent).",
          ],
          bullets: [
            "Eine vom Agenten angelegte Sitzung speichert die Seitendaten ohne Screenshot, und ein Agenten-Pin speichert den Kommentar mit einem optionalen Locator statt gemessener Geometrie.",
            "MCP rehydratisiert oder synchronisiert den Browser-Entwurf nicht; die Erweiterung bleibt die Schreibende des aktiven Entwurfs, und ein späteres explizites Speichern ersetzt die gespeicherte Sitzung unter derselben id.",
            "Teilen bleibt explizit: Veröffentliche einen Share aus dem Workspace oder lass einen Agenten mit dem Scope zum Ändern von Freigaben ihn veröffentlichen oder widerrufen.",
          ],
        },
        {
          heading: "Einen Agenten mit der lokalen App verbinden",
          paragraphs: [
            "Die lokale Pinar-Anwendung bietet dieselbe Model-Context-Protocol-Oberfläche für Agenten, die auf demselben Computer laufen, und ist bewusst offen: Kein Konto, Login oder API-Schlüssel ist beteiligt. Siehe [Visuellen Kontext an einen Agenten senden](/help/agents/send-to-agent).",
            "Standardmäßig listet der lokale MCP-Katalog nur `pinar.search` zum Finden der Lese- und Schreib-APIs und `pinar.execute` zum Aufrufen dieser APIs aus einem Skript. Pro Ausführung sind bis zu 50 Schreibversuche möglich. Schreibvorgänge werden sofort wirksam und sind nicht transaktional. Setze `PINAR_MCP_CODE_MODE=off` in der Umgebung des lokalen Servers, um den klassischen Katalog mit einzeln aufrufbaren Werkzeugen wiederherzustellen.",
            "List-Tools gliedern ihre Ergebnisse in Seiten, bis zu 50 pro Seite, sodass ein Agent einen großen Workspace Seite für Seite durchläuft. Reorder-Tools erwarten die vollständige Liste der Elemente und lehnen eine teilweise ab, bevor sich etwas bewegt. Siehe [Visuellen Kontext an einen Agenten senden](/help/agents/send-to-agent).",
          ],
          bullets: [
            "Weil die Verbindung lokal ist, arbeitet der Agent nur mit den auf diesem Computer gespeicherten Aufnahmen und braucht Pinar Cloud nie.",
            "Der größte Teil der Cloud-Tool-Oberfläche ist lokal verfügbar; die Cloud-Ergänzungen umfassen die Verwaltung von API-Schlüsseln, Freigaben, Einstellungen und Mitwirkenden.",
          ],
        },
        {
          heading: "API-Schlüssel erstellen und verwalten",
          paragraphs: [
            "Pro-Konten können in Pinar Cloud unter Einstellungen → „API-Schlüssel“ Schlüssel erstellen. Gib dem Schlüssel einen Namen und wähle „Kein Ablaufdatum“ oder ein zukünftiges Datum, ohne 90-Tage-Grenze. Wähle die Scopes: „Lesen“ liest Inhalte; „Inhalte verwalten“ erlaubt auch Änderungen; „Vollständig“ umfasst alle Scopes außer dem Erstellen und Widerrufen untergeordneter Schlüssel; „Benutzerdefiniert“ bietet Lesen und Ändern für Projekte, Collections, Chargen, Sitzungen, Pins, Kommentare, Freigaben, Mitwirkende, Einstellungen und API-Schlüssel.",
            "Ein Schlüssel kann das gesamte Konto oder ein Projekt, eine Collection, eine Sitzung oder eine Charge abdecken. Auf eine Ressource beschränkte Schlüssel erlauben nur das Lesen von Inhalten. Unter Benutzerdefiniert aktiviert Ändern auch Lesen; das Abwählen von Lesen deaktiviert Ändern. Bestehende Schlüssel behalten ihren bisherigen Zugriff.",
            "Kopiere den Schlüssel vor dem Schließen des Dialogs: Der geheime Wert erscheint nur einmal und lässt sich nicht wiederherstellen. Die Liste zeigt Scopes, Ressource, Ablaufdatum, letzte Nutzung und gegebenenfalls den übergeordneten Schlüssel. Der Verlauf zeigt Erstellungen und Widerrufe und kann weitere Ereignisse laden. Ein Widerruf beendet den Zugriff sofort; Anfragen nach Ressourcen außerhalb des Schlüsselumfangs erhalten eine Antwort, dass die Ressource nicht gefunden wurde.",
            "Nur Benutzerdefiniert erlaubt es, das Erstellen und Widerrufen untergeordneter Schlüssel über MCP freizugeben. Jeder Schlüssel kann bis zu fünf aktive untergeordnete Schlüssel haben. Deren Scopes müssen in seinen enthalten sein, und ihre Gültigkeit darf seine nicht überschreiten. Ein Konto hat höchstens 20 aktive Schlüssel, untergeordnete eingeschlossen. Sie können keine weiteren Schlüssel erstellen. Der Widerruf des übergeordneten Schlüssels widerruft auch seine untergeordneten Schlüssel. Jeder geheime Wert erscheint einmal; der Verlauf erfasst nur Erstellung und Widerruf.",
            "Mit passenden Scopes kann ein MCP-Agent Freigaben lesen, Einstellungen lesen und ändern sowie Mitwirkende eigener Collections auflisten, einladen oder deren Zugriff widerrufen. App und MCP teilen sich ein Limit von 20 Einladungen pro Stunde und Konto; nur die eingeladene Person kann annehmen. Der Webassistent liest Freigaben, Einstellungen und Mitwirkende, verwaltet aber keine Schlüssel, lädt keine Mitwirkenden ein, widerruft deren Zugriff nicht und ändert noch keine Einstellungen. Siehe [Visuellen Kontext an einen Agenten senden](/help/agents/send-to-agent).",
            "Wenn der Codemodus in Pinar Cloud aktiviert ist, nehmen MCP-Skripte Änderungen über pinar.execute im Rahmen der Scopes des API-Schlüssels vor, und der Server protokolliert diese Aufrufe.",
          ],
          bullets: [
            "Gib jedem Agenten oder jeder Automatisierung seinen eigenen Schlüssel, damit der Widerruf eines die anderen nicht stört.",
            "Schlüssel funktionieren mit MCP-Clients, die benutzerdefinierte Header unterstützen, und mit der REST-API und privaten Markdown-Links; das „API-Schlüssel“-Panel erklärt, wie der Schlüssel verwendet wird.",
          ],
        },
      ],
    },
    "handoff-formats": {
      title: "Handoff-Formate und Ziele",
      summary:
        "Wähle compact- oder full-Kontext und eine agentenspezifische Darstellung, ohne die Capture-Identität zu ändern.",
      sections: [
        {
          heading: "Compact und full",
          paragraphs: [
            "Der compact-Modus entfernt redundantes Locator- und Geometrie-Rauschen und behält die Korrelation. Der full-Modus behält die ungekürzte Payload. Eine separate Präferenz schließt Screenshots ein oder aus; das Deaktivieren bewahrt Metadaten, Pins, Locator, Review und Handoff und vermeidet Bildspeicherung. Inline-Bilddaten werden aus Text-Payloads entfernt, um überlange Prompts zu verhindern. Der Settings-Dialog im Workspace synchronisiert diese Zustellpräferenzen mit dem aktiven Backend.",
          ],
        },
        {
          heading: "Agent-Adapter",
          paragraphs: [
            "Pinar kann Präambel und Markdown-Form für Claude, Codex, Grok und andere unterstützte Coding-Agent-Ziele anpassen. Der zugrunde liegende `captureId`-, `pinId`- und visual-context-Vertrag bleibt gleich.",
          ],
        },
        {
          heading:
            "Zustellmodus in den Erweiterungsoptionen wählen, bevor du kopierst",
          paragraphs: [
            "In den Erweiterungsoptionen setzt ein Schalter handoffMode auf full, wenn aktiviert, und auf compact, wenn deaktiviert. compact ist der gespeicherte Standard und behält jede nützliche Tatsache einmal: `pinId`, comment, cssSelector, domPath und innerText, plus box oder coords nur für Flächen-Pins oder Pins ohne Locator. full behält die ungekürzte Capture. Beide Projektionen entfernen weiterhin data:-Screenshot-URLs aus dem JSON; ein Inline-Bild wird als null-URL und screenshot_inline-Warnung gespeichert, damit der Prompt begrenzt bleibt.",
            "Klicke auf Save, damit preferences:set handoffMode und `includeScreenshot` in das aktive Backend und chrome.storage.sync schreibt. Unbekannte handoffMode-Werte fallen auf compact zurück; `includeScreenshot` ist standardmäßig true. Adapter-Ziele sind cursor, claude, codex und grok: jedes stellt die eigene Präambel voran, aber `captureId`, pinIds und comments bleiben identisch. Der copy-viewer-content-Schalter ist deaktiviert, sobald includeViewer aus ist.",
          ],
          bullets: [
            "Setze den compact/full-Schalter und den `includeScreenshot`-Schalter und klicke vor dem nächsten Kopieren auf Save.",
            "Lass `includeScreenshot` an, es sei denn, du willst bewusst Metadaten, Pins, Locator und Handoff ohne Bildspeicherung.",
            "Kopiere nach dem Speichern einmal und bestätige, dass jedes Einfügen über einen Adapter weiterhin dieselbe `captureId` und dieselben pinIds teilt.",
          ],
        },
      ],
    },
    "ai-features": {
      title: "KI-Funktionen und ihre Tests",
      summary: "Teste Sprachtranskription, verwandle einen aufgezeichneten Browserablauf in knappe, ausformulierte Reproduktionsschritte und sieh, wo der Assistent hilft.",
      sections: [
        {
          heading: "Den Assistenten fragen",
          paragraphs: [
            "Der Assistent ist ein Chat, der Fragen zu deinen Projekten, Sitzungen und Pins beantwortet und sie ordnet, sobald du jeden Vorschlag bestätigst. Die lokale App betreibt ihn mit der KI, die du eingerichtet hast; in Pinar Cloud gehört er zu Pro, und jede Nachricht verbraucht 3 KI-Credits. [Den Assistenten fragen](/help/agents/assistant) erklärt, wie er funktioniert.",
          ],
        },
        {
          heading: "Reproduktion in Pinar Cloud",
          paragraphs: [
            "In Pinar Cloud steht die Reproduktion berechtigten angemeldeten Konten zur Verfügung, und jede Generation der ausformulierten Schritte verbraucht 1 KI-Credit; eine fehlgeschlagene Generation erstattet ihn. [Pinar-Cloud-KI-Credits für Sprache und Assistent](/help/cloud/ai-credits) erklärt Guthaben und Erstattungen.",
          ],
        },
        {
          heading: "Sprachkommentar transkribieren",
          paragraphs: [
            "Beginne einen Pin-Kommentar und wähle das Mikrofon. Nimm bis zu 120 Sekunden auf, wähle dann ■, um die Transkription in den Kommentar einzufügen. Prüfe den Text und wähle Hinzufügen, um den Pin zu speichern; ✕ verwirft die Aufnahme. In Pinar Cloud benötigt die Sprachtranskription ein Pro-Konto und verbraucht KI-Credits; der Leitfaden Pinar-Cloud-KI-Credits für Sprache und Assistent erklärt die Kostenstufen und Erstattungen. In der lokalen App nutzt Sprache das in Einstellungen → KI-Assistent hinterlegte Transkriptionsmodell auf deinem eigenen OpenAI-kompatiblen Endpunkt, ohne Credits. Der API-Schlüssel des Endpunkts muss Audio-Transkription erlauben.",
          ],
        },
        {
          heading: "Ausformulierte Reproduktionsschritte erzeugen",
          paragraphs: [
            "Öffne die Erfassungsleiste und drücke `G`, um aufzuzeichnen. Benutze die Seite, öffne Pinar erneut, setze einen Pin und schließe unter macOS mit `Command+Enter` oder unter Windows und Linux mit `Alt+Enter` ab. Die Erweiterung erfasst Navigation, Klicks, Eingaben, Tasten und relevante Scrollbewegungen; sensible Werte bleiben verborgen.",
            "Öffne die gespeicherte Sitzung. Reproduktion zeigt die rohe Zeitleiste, die du vor Ausformulierte Schritte erzeugen bearbeiten kannst. Die KI erstellt daraus und aus den Pin-Kommentaren knappe Anweisungen, speichert sie mit der Sitzung und fügt sie der Übergabe an deinen lokalen Agenten hinzu.",
          ],
          bullets: [
            "Bearbeite oder entferne störende Zeitleistenereignisse vor der Generierung.",
            "Prüfe die erzeugten Anweisungen vor der Übergabe an deinen lokalen Agenten.",
            "Überlasse projektspezifische automatisierte Tests dem lokalen Agenten, der Repository und Konventionen im Kontext hat.",
          ],
        },
        {
          heading: "Eigene KI in der lokalen App nutzen",
          paragraphs: [
            "Die lokale App kann Sprachkommentare transkribieren, bereinigen und den Assistenten betreiben, mit KI, die du bereitstellst, statt mit Pinar Cloud. Öffne Einstellungen → KI-Assistent und wähle einen Modus: „Deaktiviert“ schaltet die KI ab, „Lokale KI“ nutzt einen Server auf demselben Computer, und „BYOK“ verbindet sich direkt mit einem Remote-Anbieter mit deinem eigenen Schlüssel. Beide aktiven Modi nehmen einen OpenAI-kompatiblen Endpunkt und das genaue Modell, das er anbietet, plus ein optionales Transkriptionsmodell an: Lass das Feld leer, um Sprache auszulassen.",
            "Bei „BYOK“ wird der API-Schlüssel im Credentials-Vault deines Betriebssystems gespeichert, nicht in den Pinar-Einstellungen. „Verbindung testen“ und „Speichern“ prüfen das Modell und das Transkriptionsmodell, bevor sie fertig sind. Wenn nur das Transkriptionsmodell fehlschlägt, sagt die Nachricht warum — zum Beispiel, dass dem Schlüssel die Audio-Berechtigung fehlt — und das Speichern funktioniert weiterhin für die Funktionen, die keine Stimme brauchen. Sprachkommentare brauchen einen Endpunkt, der Audio-Transkription erlaubt. Siehe [KI-Funktionen und ihre Tests](/help/agents/ai-features).",
          ],
          bullets: [
            "Sprachtranskription, Bereinigung und der Assistent in der lokalen App nutzen deinen Anbieter direkt und verbrauchen keine Pinar-Cloud-Credits. Die „Ausformulierte Schritte erzeugen“-Aktion im Viewer wird nur in Pinar Cloud angeboten.",
            "Anfragen gehen nur von der lokalen App zu deinem Endpunkt; sie wechseln nie von selbst zu Pinar Cloud.",
          ],
        },
        {
          heading: "Transkription mit KI bereinigen",
          paragraphs: [
            "Standardmäßig setzt ein aufgenommener Sprachkommentar die rohe Transkription in den Pin. Der Schalter „Transkription mit KI bereinigen“ in den Erweiterungsoptionen unter Erfassung → Übergabe an den Agenten — und der Schalter „Sprachtranskriptionen bereinigen“ in Einstellungen → „KI-Nutzung“ in Pinar Cloud — geben die Transkription zuerst durch das KI-Modell, sodass der Pin den Kommentar erhält, den du beabsichtigt hast: Füllwörter und Fehlstarts werden entfernt, und das Modell kann kurze Akzeptanzkriterien neben den Kommentar setzen.",
            "Ist der Schalter aus, wird die Transkription direkt zum Kommentar, bis zur Längengrenze des Kommentars, ohne Umschreiben durch KI. In der lokalen App nutzt die Bereinigung das Modell, das du in Einstellungen → KI-Assistent eingerichtet hast. In Pinar Cloud läuft sie mit denselben KI-Credits, die die Sprachtranskription bereits verwendet.",
          ],
          bullets: [
            "Das Ergebnis wird direkt in das Kommentarfeld eingefügt. Prüfe es und wähle Hinzufügen, um den Pin zu speichern. Die ursprüngliche Transkription wird außerdem in die Zwischenablage kopiert; sie wird nicht separat mit dem Pin gespeichert.",
            "Die Bereinigung ist standardmäßig aus. Schalte sie in den Erweiterungsoptionen unter Erfassung → Übergabe an den Agenten für lokale Aufnahmen ein, oder in Einstellungen → „KI-Nutzung“ für Pinar Cloud.",
          ],
        },
      ],
    },
    assistant: {
      title: "Den Assistenten fragen",
      summary: "Frag in einem Chat nach deinen Projekten, Sitzungen und Pins und lass den Assistenten sie ordnen, sobald du jede Änderung bestätigst.",
      sections: [
        {
          heading: "Was der Assistent ist",
          paragraphs: [
            "Der Assistent ist ein Chat in Pinar, in der lokalen App und in Pinar Cloud. Er beantwortet Fragen zu deinen Projekten, Sammlungen, Sitzungen, Stapeln und Pins, auch dazu, was auf dem Screenshot eines Pins zu sehen ist.",
            "Er kann deine Arbeit auch ordnen: Elemente erstellen, umbenennen, verschieben und löschen, Pins kommentieren, abschließen oder wieder öffnen. Das tut er immer über einen Vorschlag, und nichts ändert sich, bevor du ihn bestätigst.",
          ],
        },
        {
          heading: "Den Assistenten öffnen",
          paragraphs: [
            "Wähle im Arbeitsbereich oben auf der Seite die Schaltfläche „Assistent“, um den Chatbereich zu öffnen. Schreib in „Frag den Assistenten…“ und drück `Enter` zum Senden; `Shift+Enter` beginnt eine neue Zeile.",
            "Ist in der lokalen App noch keine KI eingerichtet, zeigt der Bereich „KI-Einstellungen öffnen“. In Pinar Cloud ohne Pro zeigt er „Pläne ansehen“.",
          ],
        },
        {
          heading: "Was du fragen kannst",
          paragraphs: [
            "Frag in deinen eigenen Worten nach allem, was du erfasst hast. Einige Beispiele für Fragen und Bitten:",
          ],
          bullets: [
            "„Welche Pins in der Sammlung Checkout sind noch offen?“",
            "„Was zeigt der Screenshot von Pin 3?“",
            "„Verschiebe die Sitzungen zum Header in die Sammlung Design.“",
            "„Schließe Pin 2 ab und kommentiere, dass die Korrektur live ist.“",
          ],
        },
        {
          heading: "Nichts ändert sich ohne deine Bestätigung",
          paragraphs: [
            "Wenn du um eine Änderung bittest, antwortet der Assistent mit einer Karte, die sie beschreibt. Nichts ändert sich, bevor du „Bestätigen“ wählst; mit „Ablehnen“ verwirfst du sie. Eine Karte, die zu lange wartet, läuft ab, und du kannst erneut fragen.",
            "Manche Aktionen lassen sich auf derselben Karte rückgängig machen: Nach der Ausführung zeigt die Karte „Rückgängig“ und wie lange das noch möglich ist. Aktionen, die sich nicht rückgängig machen lassen, sind schon vor dem Bestätigen mit „Kann nicht rückgängig gemacht werden“ markiert.",
          ],
        },
        {
          heading: "In der lokalen App",
          paragraphs: [
            "Die lokale App nutzt die KI, die du in Einstellungen → KI-Assistent eingerichtet hast, und verbraucht keine Pinar-Credits. Ohne ein Modell für semantische Suche durchsucht der Assistent deine Pins nach ihrem Text.",
          ],
        },
        {
          heading: "In Pinar Cloud: Pro und Credits",
          paragraphs: [
            "In Pinar Cloud gehört der Assistent zu Pro. Jede Nachricht, die du sendest, verbraucht 3 KI-Credits, und eine fehlgeschlagene Antwort gibt sie zurück. Einen Vorschlag zu bestätigen oder rückgängig zu machen kostet keine Credits.",
            "Es sind dieselben Credits wie bei der Sprachtranskription, und Credit-Pakete können nur mit Pro gekauft werden. [Pinar-Cloud-KI-Credits für Sprache und Assistent](/help/cloud/ai-credits) erklärt Guthaben und Erstattungen.",
          ],
        },
        {
          heading: "Pinar die Sammlung wählen lassen",
          paragraphs: [
            "Schalte in Einstellungen → „Aufnahme“ die Option „Sammlung automatisch wählen“ ein. Pinar wählt dann für jede neue Aufnahme eine deiner vorhandenen Sammlungen; im Zweifel landet die Aufnahme im „Posteingang“. Aufnahmen aus demselben Stapel bleiben zusammen. Die Option braucht verfügbare KI. Bleibt die Option ohne verfügbare KI eingeschaltet, landen neue Aufnahmen im „Posteingang“; um das Ziel selbst zu wählen, schalte die Option aus. In Pinar Cloud verbraucht jede Aufnahme, für die die KI die Sammlung wählt, 1 KI-Credit; eine fehlgeschlagene oder abgelaufene Wahl erstattet ihn, und ohne Guthaben wird die KI nicht aufgerufen und die Aufnahme landet im „Posteingang“. [Pinar-Cloud-KI-Credits für Sprache und Assistent](/help/cloud/ai-credits) erklärt Guthaben und Erstattungen.",
          ],
          bullets: [
            "Eine so abgelegte Sitzung zeigt eine kleine Markierung. Zeig darauf oder fokussiere sie, um „Automatisch abgelegt. Zum Korrigieren verschieben.“ zu lesen.",
            "Ist die Sammlung falsch, verschieb die Sitzung in die richtige. Das korrigiert die Wahl und entfernt die Markierung.",
          ],
        },
        {
          heading: "Datenschutz",
          paragraphs: [
            "Die Kommentare und Screenshots, die der Assistent verwendet, gehen in der lokalen App an den KI-Anbieter, den du eingerichtet hast, und in Pinar Cloud an die KI-Anbieter von Pinar, wo der Screenshot auch dazu dient, den Pin zu beschreiben und auffindbar zu machen; [Wo deine Daten liegen](/help/privacy/where-data-lives) erklärt die Details.",
          ],
        },
      ],
    },
    "closed-loop-review": {
      title: "Die Agent-Review-Schleife schließen",
      summary:
        "Verfolge, was ein Agent geändert hat, prüfe es als Mensch und öffne nur erneut, wenn eine weitere Korrektur nötig ist.",
      sections: [
        {
          heading: "Agent-Rückmeldung",
          paragraphs: [
            "Ein Agent kann jeden Pin als changed, blocked, not applicable oder not located melden, mit summary, reason, geänderten Dateien, commit und pull request. Wiederholte Zustellung mit demselben Idempotenzschlüssel ist sicher; widersprüchlicher Inhalt unter diesem Schlüssel wird abgelehnt.",
          ],
        },
        {
          heading: "Menschliche Prüfung",
          paragraphs: [
            "Ein changed-Ergebnis setzt einen open- oder reopened-Pin auf correction ready. Nur ein Mensch kann eine Korrektur akzeptieren oder einen accepted-Pin erneut öffnen. Agenten können ihre eigene Arbeit nicht akzeptieren, und ungültige Zustandsübergänge werden abgelehnt.",
          ],
          bullets: [
            "Normaler Ablauf: open → correction ready → accepted.",
            "Wenn die Prüfung fehlschlägt: accepted → reopened → correction ready.",
          ],
        },
        {
          heading: "Eine Ausführung erfassen und als Mensch akzeptieren",
          paragraphs: [
            "Ein Agent meldet Arbeit zur `captureId` der Capture und zu jeder `pinId`. Wiederhole eine Zustellung mit demselben Schlüssel nur, wenn das Ergebnis unverändert ist; eine andere Zusammenfassung, andere Dateien oder ein anderer Status brauchen einen neuen Schlüssel. Unbekannte Pins oder Captures werden abgelehnt, ohne private Kommentare zu wiederholen.",
            "Eine Person akzeptiert eine Korrektur oder öffnet einen accepted-Pin in der Review-Oberfläche erneut. Agenten können ihre eigene Arbeit nicht akzeptieren. Nach einem menschlichen erneuten Öffnen ist der vorgesehene Retry ein zweites changed-Ergebnis. Lass anonyme Loop-Metriken aus, sofern du nicht opt-in aktivierst.",
          ],
          bullets: [
            "Veröffentliche ein changed-Ergebnis für dieselbe `captureId` und `pinId` und bestätige, dass der Viewer den Pin als bereit zur Annahme zeigt.",
            "Verwende einen Zustellschlüssel nur erneut, wenn das Ergebnis identisch ist; erzeuge einen neuen Schlüssel, wenn sich Dateien, Zusammenfassung oder Status tatsächlich geändert haben.",
            "Wenn die Prüfung fehlschlägt, öffne als Mensch erneut, veröffentliche ein zweites Ergebnis, akzeptiere erneut und behalte die Capture-IDs vorher und nachher.",
          ],
        },
      ],
    },
    "handoff-troubleshooting": {
      title: "Kopier- und Übergabewarnungen beheben",
      summary:
        "Zwischenablage-, Helper-, Screenshot- oder Viewer-Fehler beheben, ohne die Annotationen zu verlieren.",
      sections: [
        {
          heading: "Wiederherstellung der Zwischenablage",
          paragraphs: [
            "Pinar verwendet zuerst die Clipboard-API des Browsers über ein Offscreen-Dokument und fällt auf eine versteckte Textauswahl zurück, wenn Berechtigung oder Fokus sie blockieren. Wenn jeder Kopiermechanismus fehlschlägt, wird das Overlay wiederhergestellt, sodass deine Pins und Kommentare bearbeitbar bleiben.",
          ],
        },
        {
          heading: "Eingeschränkt bedeutet nicht unkorreliert",
          paragraphs: [
            "`screenshot_missing` bedeutet, dass das Bild nicht gespeichert werden konnte. `helper_unavailable` bedeutet, dass der lokale Dienst nicht erreicht wurde. `viewer_unavailable` bedeutet, dass keine Viewer-URL erzeugt wurde. Fahre mit Kommentar, DOM-Pfad, Selektor, Pin-Koordinaten, `captureId` und `pinId` fort und wiederhole nur die fehlende Ebene.",
          ],
        },
        {
          heading:
            "Den Kopierpfad nachvollziehen, wenn die Symbolleiste einen Fehler meldet",
          paragraphs: [
            "Zum Kopieren sind ein gespeicherter Kommentar und mindestens ein Pin erforderlich. Die Symbolleiste zeigt „Sitzung wird gespeichert…“, blendet Overlays aus, erfasst den Screenshot und fordert das Offscreen-Dokument auf, text/html und text/plain zu schreiben. Offscreen versucht zuerst navigator.clipboard.write und fällt auf ein copy-Ereignis plus execCommand zurück. Wenn dieses Schreiben nicht ok ist, versucht das Content-Skript weiterhin writePlainText auf der zurückgegebenen Plain-Payload: clipboard.writeText, dann eine versteckte Textarea-Auswahl.",
            "Wenn jeder Kopierpfad fehlschlägt, sendet die Seite overlays:hidden mit hidden false, zeigt kurz „Kopieren fehlgeschlagen“ und lässt Pins bearbeitbar. Ein erfolgreiches Kopieren zeigt „Erfolgreich kopiert!“ oder „Erfolgreich kopiert!“ plus „kein Screenshot“, „Helfer nicht verfügbar“ oder „kein Viewer“ und beendet dann die Sitzung. Diese Suffixe entsprechen `screenshot_missing`, `helper_unavailable` und `viewer_unavailable`. screenshot_inline gehört nicht zu den eingeschränkten Übergabewarnungen. Ein Einfügen ohne geschlossene pinar-visual-context-Fence kann nicht als JSON geparst werden.",
          ],
          bullets: [
            "Wenn die Symbolleiste „Zuerst einen Kommentar schreiben“ oder „Zuerst einen Pin setzen“ anzeigt, schließe diesen Pin ab und drücke erneut `Command+Enter` / `Alt+Enter`.",
            "Wenn „Kopieren fehlgeschlagen“ erscheint, bestätige, dass die Pins noch auf der Seite sind, erteile bei Aufforderung die Zwischenablageberechtigung und wiederhole das Kopieren.",
            "Lies das Suffix von „Erfolgreich kopiert!“: „kein Screenshot“, „Helfer nicht verfügbar“ und „kein Viewer“ benennen die fehlende Ebene, die du ohne Verwerfen der Kommentare erneut versuchen kannst.",
          ],
        },
        {
          heading: "Meldungen beim Abschließen einer Sitzung",
          paragraphs: [
            "Wenn das Abschließen fehlschlägt, weil der finale Screenshot nicht erfasst werden kann, zeigt die Symbolleiste eine dieser Meldungen statt eines generischen Fehlers, und die Sitzung bleibt auf der Seite für einen erneuten Versuch. Jede Meldung nennt Ursache und Lösung:",
          ],
          bullets: [
            "„Ein Pin liegt außerhalb des sichtbaren Bereichs · in den sichtbaren Bereich bringen und erneut versuchen“ — Scrolle, bis das gepinnte Element sichtbar ist, und schließe die Sitzung erneut ab.",
            "„Die Seite hat sich während der Aufnahme geändert · auf der Seite bleiben und erneut versuchen“ — Schließe erneut von der annotierten Seite ab, ohne sie zu verlassen.",
            "„Der annotierte Tab war nicht aktiv · dorthin zurückwechseln und erneut versuchen“ — Wechsele zum annotierten Tab und schließe erneut ab.",
            "„Screenshot nicht aufgenommen · zur annotierten Seite zurückkehren und erneut versuchen“ — Kehre zur annotierten Seite zurück und schließe erneut ab.",
          ],
        },
      ],
    },
    "organize-projects": {
      title: "Projekte und Sitzungen organisieren",
      summary:
        "Captures verschieben, ohne sie zu verlieren, und Personal als geschützten Fallback behalten.",
      sections: [
        {
          heading: "Projekte und Fallback",
          paragraphs: [
            "Projekte gruppieren Collections und Sitzungen. Personal ist das geschützte Standardprojekt und Inbox ist seine geschützte Collection. Das Löschen eines anderen Projekts überführt dessen Sitzungen in den Fallback, anstatt sie zu zerstören.",
          ],
        },
        {
          heading: "Verschieben und sortieren",
          paragraphs: [
            "Ziehe Sitzungen zwischen Collections, um sie neu zu ordnen, oder nutze Move to in der Sammelaktion für eine Auswahl.",
          ],
        },
        {
          heading: "Prüfen, wo eine verschobene Sitzung landet",
          paragraphs: [
            "Öffne eine Collection, um die gespeicherte manuelle Reihenfolge zu sehen und zu ändern, indem du eine Sitzung auf ihren Nachbarn ziehst. Wenn keine Collection ausgewählt ist, sortiert die Liste nach Erstellungsdatum statt nach dieser gespeicherten Reihenfolge.",
            "Ein Ziehen beginnt an der Karte oder Tabellenzeile, nicht über Suche, Kontrollkästchen oder das Aktionsmenü (`data-no-dnd`). Wenn die gezogene Sitzung bereits mit anderen ausgewählt ist, wandern alle ausgewählten ids mit; andernfalls wird nur diese Sitzung verschoben. Move to fragt nach einem Projekt, dann nach einer Collection im abgeflachten Baum dieses Projekts; ein Projektwechsel leert das Collection-Feld, und ein Projekt ohne Collections ist deaktiviert. Die Sitzung wird an der nächsten Position im Ziel angehängt. Das Löschen von Personal wird abgelehnt; das Löschen eines anderen Projekts hängt dessen Sitzungen in bestehender Reihenfolge an Inbox an und entfernt die Collections dieses Projekts.",
          ],
          bullets: [
            "Um die Reihenfolge in einer Collection zu ändern, ziehe eine Sitzung auf ihren Nachbarn.",
            "Um mehrere Sitzungen zu verschieben, wähle sie zuerst aus und ziehe dann eine ausgewählte Karte oder öffne Move to; das Ziehen einer nicht ausgewählten Karte verschiebt nur diese Sitzung.",
            "Nach dem Löschen eines Nicht-Personal-Projekts öffne Personal / Inbox und prüfe das Ende der Liste auf die angehängten Sitzungen, bevor du sie erneut einsortierst.",
          ],
        },
      ],
    },
    "nested-collections": {
      title: "Verschachtelte Collections verwenden",
      summary:
        "Baue in jedem Projekt eine Hierarchie auf und ordne sie neu, ohne Kindbeziehungen abzuflachen.",
      sections: [
        {
          heading: "Collection-Baum",
          paragraphs: [
            "Collections können über- und untergeordnete Collections haben. Das Ziehen eines Zweigs erhält Tiefe und Nachfahrenbeziehungen, während er innerhalb desselben Projektbaums verschoben wird. Zyklen, unbekannte Eltern und Verschachtelung unter einem geschützten Container werden abgelehnt. Das Löschen eines Elternelements stuft seine Kind-Collections in bestehender Reihenfolge auf die Elternebene hoch.",
          ],
        },
        {
          heading: "Ziele beim Capture",
          paragraphs: [
            "Die Erweiterung kann vor dem Speichern in die Cloud ein Projekt oder eine Collection als Ziel wählen. Wenn ein ausgewähltes Ziel nicht mehr verfügbar ist, hält der geschützte Personal/Inbox-Fallback die Sitzung erreichbar.",
          ],
        },
        {
          heading: "Einen Zweig einrücken und dann das Elternelement prüfen",
          paragraphs: [
            "Beim Ziehen einer Collection wird der horizontale Versatz in 18-Pixel-Einrückungsschritten gemessen. Die projizierte Tiefe wird so begrenzt, dass sie nicht tiefer als eine Ebene unter dem vorherigen Geschwisterelement und nicht flacher als das nächste Geschwisterelement werden kann. Das Ablegen eines Zweigs auf einem seiner Nachfahren wird ignoriert, und der Baum bleibt unverändert. Geschützte Collections bleiben auf Tiefe 0, und die sortierbare Liste behandelt Kinder einer geschützten Collection als Wurzeln, sodass sie nicht unter diesem geschützten Container verschachtelt bleiben können.",
            "Im Zielauswähler der Erweiterung gibt `destination:get` ein CaptureDestination (`projectId` und `collectionId`) plus den Projektbaum zurück, wobei verschachtelte Collections um 16 Pixel pro Tiefe eingerückt sind. Ein Projektwechsel speichert sofort die geschützte Collection dieses Projekts, falls eine existiert, andernfalls die erste Collection. Wenn `destination:set` fehlschlägt, zeigt die Optionsseite den destination-unavailable-Fehler und lädt `destination:get` neu, damit eine fehlende Collection nicht ausgewählt bleibt. Ein leerer Baum zeigt einen deaktivierten Inbox-Platzhalter.",
          ],
          bullets: [
            "Ziehe eine Collection nach rechts, um sie unter dem vorherigen Geschwisterelement zu verschachteln, oder nach links zur Wurzel; wenn das Ablegen abgelehnt wird, bleibt die parentId-Liste unverändert.",
            "Klappe ein Elternelement nur ein, wenn du eine kürzere Seitenleiste brauchst; ausgeblendete Nachfahren bleiben im Baum und bewegen sich weiterhin mit dem gezogenen Zweig.",
            "Nach einem Fehler beim Speichern des Ziels öffne die Erweiterungsoptionen erneut und bestätige, dass Projekt und Collection einem aktuellen Baumeintrag entsprechen, bevor der nächste Cloud-Capture erfolgt.",
          ],
        },
      ],
    },
    "find-manage-share": {
      title: "Sitzungen finden, verwalten und teilen",
      summary:
        "Durchsuche jedes nützliche Feld, filtere Review-Arbeit, führe Sammelaktionen aus und veröffentliche nur, was du beabsichtigst.",
      sections: [
        {
          heading: "Suche und Ansichten",
          paragraphs: [
            "Die Suche findet Treffer in Seitentitel, URL, Beschreibung, Pin-Kommentaren und CSS-Selektoren. Filter für Pin-Anzahl und Review-Status können kombiniert werden. Wechsle zwischen Kartenraster und Tabelle; die Tabelle bietet 15, 30, 60 oder 100 Zeilen pro Seite und merkt sich die Ansicht lokal.",
          ],
        },
        {
          heading: "Sammel- und Freigabeaktionen",
          paragraphs: [
            "Wähle Sitzungen in jeder der beiden Ansichten aus, um sie gemeinsam zu verschieben oder zu löschen. Das Löschen einer Sitzung ist dauerhaft: Es entfernt den Screenshot sowie Agent-Ausführungen, Pin-Ergebnisse, Reviews und Review-Ereignisse. Öffentliche Viewer für Sitzungen, Projekte und Collections sind unlisted statt zugriffskontrolliert; jede Person mit einem gültigen Link kann einen öffnen. Aggregierte Viewer können kombiniertes Markdown für jede enthaltene Sitzung kopieren.",
          ],
        },
        {
          heading: "Filter kombinieren und dann öffentliches Markdown kopieren",
          paragraphs: [
            "Die Suche entfernt umgebende Leerzeichen und sucht als groß-/kleinschreibungsunabhängige Teilzeichenkette. Eine nur aus Leerzeichen bestehende Abfrage lässt jede Sitzung zu, bis Filter für Pin-Anzahl oder Review-Status sie ausschließen. Die Kontrollkästchen für die Pin-Anzahl sind Buckets von 1, 2–5 und 6 oder mehr; eine Sitzung muss mindestens einem ausgewählten Bucket entsprechen. Review-Status-Filter laufen gegen gespeicherte reviewCounts; fehlen diese Zählungen, wird jeder Pin als open behandelt. Das Ändern von Suche, einem der Filter, Collection oder Projekt setzt die Paginierung auf die erste Seite zurück.",
            "Alles auswählen im Raster gilt nur für die aktuelle Kartenseite; Alles auswählen in der Tabelle gilt für die aktuelle Tabellenseite. Dieser Browser merkt sich die Wahl zwischen Raster und Tabelle. Sammellöschen fragt nach Bestätigung und entfernt dann jede ausgewählte Sitzung. Ein öffentlicher Projekt- oder Collection-Viewer kopiert kombiniertes Markdown von der Freigabeseite. Wenn diese Freigabe weg ist, zeigt der Viewer einen not-found-Zustand statt einer Liste.",
          ],
          bullets: [
            "Bestätige nach dem Anwenden von Suche oder Filtern, dass die Paginierung auf Seite 1 gesprungen ist, damit du keine veraltete Seite eines älteren Ergebnissatzes liest.",
            "Nutze Move to oder Delete in der Sammel-Symbolleiste erst, wenn die Kontrollkästchen den gewünschten Sitzungen entsprechen; Clear selection leert die Menge, ohne den Speicher zu ändern.",
            "In einem aggregierten Viewer sollte Copy Markdown eine Überschrift, eine `/p/`- oder `/c/`-Viewer-URL und dann jede Sitzung als `/v/{id}`-Überschrift mit Page, Markdown, optionalem Screenshot und nummerierten Pin-Kommentaren einfügen; wenn das Kopieren mit Unable to load Markdown fehlschlägt, öffne dieselbe `.md`-URL im Browser.",
          ],
        },
      ],
    },
    "account-and-sign-in": {
      title: "Konto und passwortlose Anmeldung",
      summary:
        "Verbinde die Erweiterung, öffne den Web-Workspace und verstehe den Ablauf von Codes und Sitzungen.",
      sections: [
        {
          heading: "E-Mail-Code für Free und Pro",
          paragraphs: [
            "Erstelle dein Konto auf pinar.dev mit deiner E-Mail-Adresse. Der sechsstellige Code läuft nach zehn Minuten ab und wird nach fünf falschen Versuchen gesperrt, und ein neues Free-Konto entsteht erst nach Bestätigung des Codes. Die Erweiterung meldet sich nur in ein bestehendes Konto an: Hat die Adresse noch kein Konto, bittet sie zuerst um die Erstellung auf der Pinar-Website. Wegwerf-Anbieter werden für neue Konten gesperrt; eigene Domains sind erlaubt.",
          ],
        },
        {
          heading: "Sitzungen",
          paragraphs: [
            "Web-Sitzungen gelten 30 Tage und authentifizierte Erweiterungsgeräte 180 Tage. Codes laufen aus Sicherheitsgründen ab.",
          ],
        },
        {
          heading: "Im Einstellungen-Tab der Erweiterung anmelden",
          paragraphs: [
            "Öffne die Erweiterungsoptionen und bleibe im Tab Einstellungen. Wähle Remote-Server als Speicher, gib deine E-Mail-Adresse ein, fordere einen Code an und gib den erhaltenen Code ein, um diese Erweiterung mit deinem Konto zu verbinden. Aufnahmen einer älteren anonymen Installation werden bei der Bestätigung übertragen.",
            "Die Anfrage zeigt für unbekannte oder gesperrte Adressen dieselbe Antwort und verrät nicht, ob ein Konto existiert. Abmelden beendet die aktuelle Erweiterungssitzung.",
          ],
          bullets: [
            "Wenn keine E-Mail ankommt, warte vor einem erneuten Versuch; Codes laufen ab, und zu viele Versuche werden verzögert.",
            "Verwende einen aktuellen E-Mail-Code.",
            "Nutze Abmelden im Einstellungen-Tab der Erweiterung oder im Web-Kontomenu, wenn die aktuelle Erweiterungs- oder Web-Sitzung sofort beendet werden soll.",
          ],
        },
      ],
    },
    "plans-and-billing": {
      title: "Free, Pro und Abrechnung",
      summary:
        "Vergleiche Produktberechtigungen, verwalte ein Abonnement und behandle die Preisseite als aktuelle Preisquelle.",
      sections: [
        {
          heading: "Planstruktur",
          paragraphs: [
            "Die lokale App und ein selbst gehosteter Server bleiben kostenlos. Gehostetes Pinar Cloud folgt dem aktuellen Angebot und der Berechtigung dieses Kontos: Ein neues Konto kann eine zeitlich begrenzte Evaluierung erhalten, und ein älteres Konto kann eine bestehende Berechtigung behalten. Es gibt keine einheitliche Frist für alle Konten. Pro ist ein bezahlter Jahresplan, mit 2 GB und einmalig 500 KI-Credits beim ersten Abonnement des Kontos. In Pinar Cloud bleibt die Sprachtranskription ein Pro-Vorteil; die lokale App kann Sprache mit deinem eigenen KI-Endpunkt transkribieren. Die Plans-Seite und die Kontoberechtigungen zeigen das Angebot und das Kontingent, die jetzt gelten. Bereits in der Cloud gespeicherte Captures bleiben Aufbewahrung und Export unterworfen.",
          ],
        },
        {
          heading: "Abrechnung und Verfügbarkeit",
          paragraphs: [
            "Regionale BRL- oder globale USD-Preise und aktuelle Angebote gehören zur Plans-Seite. Das Stripe-Kundenportal übernimmt Planänderungen, Kündigung, Zahlungsmethoden und Rechnungen.",
          ],
        },
        {
          heading:
            "Checkout mit aktuellen Richtlinien und der richtigen Währung starten",
          paragraphs: [
            "Eine Zahlung auf Plans akzeptiert die aktuellen Nutzungsbedingungen, die Datenschutzerklärung und die zulässige Nutzung. Brasilien verwendet BRL-Preise; andere Länder verwenden USD.",
            "Nach einer erfolgreichen Zahlung wird das Angebot dem angemeldeten Konto gewährt und du kehrst in den Workspace zurück. Das Abrechnungsportal ist nach einem bezahlten Checkout verfügbar. Endet ein Pro-Abonnement, treten diese Cloud-Sitzungen in ein Wiederherstellungsfenster ein.",
          ],
          bullets: [
            "Ein bezahlter Checkout auf Plans akzeptiert die aktuellen Richtlinienversionen.",
            "Pro-Vorteile erfordern ein aktives Abonnement; der Kauf eines Add-ons aktiviert Pro nicht.",
            "Wenn Manage subscription nicht verfügbar ist, schließe zuerst einen bezahlten Checkout ab und öffne es dann aus einem angemeldeten Konto.",
          ],
        },
        {
          heading: "Wenn eine Evaluierung endet",
          paragraphs: [
            "Wenn eine zeitlich begrenzte Evaluierung endet, werden neue Aufnahmen in Pinar Cloud pausiert, bis das Konto ein Abonnement hat. Bereits gespeicherte Aufnahmen bleiben verfügbar und unterliegen weiterhin Aufbewahrung und Export, wie in Speicher, Aufbewahrung und Wiederherstellung beschrieben.",
          ],
        },
      ],
    },
    "ai-credits": {
      title: "Pinar-Cloud-KI-Credits für Sprache und Assistent",
      summary: "Erfahre, wie Sprache, Assistent, Reproduktion und die automatische Sammlungswahl Pinar Cloud Credits verbrauchen, wann sie zurückkommen und wie du mehr kaufst.",
      sections: [
        {
          heading: "Was Credits verbraucht",
          paragraphs: [
            "In Pinar Cloud verbrauchen die Sprachtranskription und der Assistent KI-Credits. Eine Sprachaufnahme bis 60 Sekunden reserviert 1 Credit; 61 bis 120 Sekunden reservieren 2. Bei Erfolg wird die Reservierung verbraucht. Eine fehlgeschlagene Transkription erstattet sie; eine länger als fünf Minuten unerledigte Reservierung wird automatisch erstattet.",
            "Jede Nachricht an den Assistenten in Pinar Cloud verbraucht 3 Credits, und eine fehlgeschlagene Antwort gibt sie zurück. Einen Vorschlag zu bestätigen oder rückgängig zu machen kostet keine Credits. In der lokalen App nutzt der Assistent die KI, die du eingerichtet hast, und keine Pinar-Credits.",
            "In Pinar Cloud verbraucht das Erzeugen der ausformulierten Reproduktionsschritte 1 KI-Credit pro Generation, und eine fehlgeschlagene Generation erstattet ihn.",
            "Bei eingeschalteter automatischer Sammlungswahl verbraucht jede Aufnahme, für die die KI die Sammlung wählt, 1 Credit – auch wenn die Wahl der „Posteingang“ ist; eine fehlgeschlagene oder abgelaufene Wahl erstattet ihn, und ohne Guthaben wird die KI nicht aufgerufen und die Aufnahme landet im „Posteingang“.",
          ],
        },
        {
          heading: "Guthaben",
          paragraphs: [
            "Das erste Pro-Abonnement des Kontos gewährt einmalig 500 Credits. Verlängerung, Reaktivierung oder Planwechsel gewähren sie nicht erneut. Gekaufte Pinar-Cloud-Pakete fügen 500 Credits für bis zu 12 Monate hinzu und können nur mit Pro gekauft werden. Sprache, Assistent, Reproduktion und die automatische Sammlungswahl nutzen dasselbe Guthaben.",
          ],
        },
        {
          heading: "Eine Anfrage wiederholen und Verlauf prüfen",
          paragraphs: [
            "Läuft in Pinar Cloud bereits eine Transkription, warte auf ihren Abschluss, statt die Aufnahme erneut zu senden. Fehlgeschlagene Anfragen erstatten die Reservierung, wenn möglich. Bei zu niedrigem Guthaben behält die Erweiterung den geschriebenen Kommentar und meldet den zusätzlichen Bedarf.",
            "Das zuerst ablaufende Guthaben wird zuerst verwendet. Das Kontomenü zeigt die verbleibenden Credits; es gibt keine monatliche oder jährliche Auffüllung.",
          ],
          bullets: [
            "Läuft bereits eine Transkription, warte auf ihren Abschluss, statt dieselbe Aufnahme erneut zu senden.",
            "Läuft eine Reservierung ab oder wird sie erstattet, nimm den Sprachkommentar erneut auf oder sende ihn noch einmal.",
            "Schlägt eine Antwort des Assistenten fehl, kommen ihre Credits zurück; sende die Nachricht erneut, wenn du so weit bist.",
            "Zeigt der Workspace null Credits, prüfe das Restguthaben, bevor du ein weiteres 500-Credit-Paket kaufst.",
            "Schickst du innerhalb einer Minute zu viele KI-Anfragen, wird die Anfrage vorübergehend abgewiesen; warte eine Minute und versuche es erneut.",
          ],
        },
      ],
    },
    "storage-and-retention": {
      title: "Speicher, Aufbewahrung und Wiederherstellung",
      summary:
        "Kontingente, auslaufende Add-ons, blockierte Uploads und das Wiederherstellungsfenster verstehen.",
      sections: [
        {
          heading: "Kontingent und Add-ons",
          paragraphs: [
            "Das gehostete Cloud-Kontingent ist der Speicher, den das angemeldete Konto aktuell enthält, plus jedes noch aktive Add-on. Pro umfasst 2 GB. 1-GB- und 5-GB-Add-ons gelten 12 Monate. Läuft ein Add-on über dem Kontingent ab, werden Uploads pausiert; der Überschuss hat 30 Tage Kulanz und bleibt bis Tag 90 wiederherstellbar, bevor er gelöscht werden darf. Ob ein Add-on gekauft werden kann, hängt vom aktuellen Angebot ab; prüfe die Plans-Seite und die Kontoberechtigungen.",
          ],
        },
        {
          heading: "Nach Ablauf der Berechtigung",
          paragraphs: [
            "Wenn eine auslaufende Berechtigung das Konto über dem Kontingent hinterlässt, gewährt Pinar eine 30-tägige Nachfrist, gefolgt von Wiederherstellungszugriff bis Tag 90. Danach werden überschüssige Daten bereinigungsberechtigt. Die automatische Löschung ist derzeit nicht aktiviert, daher ist die Berechtigung kein Versprechen einer sofortigen Löschung.",
          ],
        },
        {
          heading:
            "Ersetzungen unter das Kontingent bringen und die 90-Tage-Wiederherstellungsuhr nutzen",
          paragraphs: [
            "Das Kontingent ist der im Plan enthaltene Speicher plus jedes noch aktive Add-on. Das Ersetzen eines größeren Screenshots durch einen kleineren kann gelingen, wenn eine brandneue Capture das nicht täte. Uploads pausieren, sobald das Konto am oder über dem Kontingent liegt, auch während Nachfrist und Wiederherstellung.",
            "Bereits gespeicherte Cloud-Sitzungen auf einer Free-Berechtigung, die nicht als dauerhaft markiert sind, werden nach 30 Tagen bereinigungsberechtigt. Pro-Inhalte oberhalb des Free-Kontingents folgen nach Ende der bezahlten Berechtigung der 30-tägigen Nachfrist und dem 90-tägigen Wiederherstellungsfenster. Ausschließlich lokaler Verlauf auf diesem Computer wird niemals remote gelöscht. Berechtigung ist kein Versprechen einer sofortigen Entfernung.",
          ],
          bullets: [
            "Wenn neue Captures pausieren, schaffe Platz, indem du Sitzungen löschst oder einen umfangreichen Screenshot ersetzt. Erwirb ein zwölfmonatiges 1-GB- oder 5-GB-Add-on nur, wenn die Plans-Seite und die Kontoberechtigungen diesen Kauf anzeigen.",
            "Ist das Konto in der Nachfrist oder Wiederherstellung, exportiere alles noch Benötigte vor Tag 90; Berechtigung kennzeichnet nur den Überschuss und löscht selbst nicht.",
            "Erwarte nicht, dass das Deinstallieren der Desktop-App Cloud-Objekte bereinigt, und erwarte nicht, dass die Cloud den lokalen Verlauf auf diesem Computer löscht.",
          ],
        },
      ],
    },
    "sharing-links": {
      title: "Sitzungen, Projekte und Sammlungen teilen",
      summary:
        "Unlisted Viewer und Markdown-Projektionen mit den richtigen Datenschutzerwartungen nutzen.",
      sections: [
        {
          heading: "Unlisted öffentliche Links",
          paragraphs: [
            "Sitzungen, Projekte und Sammlungen in Pinar Cloud bleiben privat, bis du einen Share veröffentlichst: Das private Markdown öffnet nur mit deinem Konto oder einem autorisierten Schlüssel. Ein veröffentlichter Share ist ein nicht gelisteter Viewer für eine Sitzung, eine Charge, ein Projekt oder eine Sammlung. Er ist für alle mit dem Link öffentlich und wird nicht wie die normale Navigation indexiert. Behandle eine unlisted URL nicht als Authentifizierung für sensible Inhalte.",
          ],
        },
        {
          heading: "An einer Sammlung zusammenarbeiten",
          paragraphs: [
            "Zusammenarbeit an einer Sammlung bietet Pinar Cloud Pro-Inhabern an. Wähle im Menü der Sammlung „Mitarbeiter“, und lade dann Personen per E-Mail mit der Schaltfläche „Einladen“ ein. Der Tab listet jeden Mitarbeiter mit dem Status „Ausstehend“ oder „Akzeptiert“ auf, und „Zugriff widerrufen“ entfernt einen.",
          ],
          bullets: [
            "Eingeladene sehen im Workspace einen Hinweis „Ausstehende Einladungen“. „Einladungen ansehen“ öffnet den Dialog „Sammlungseinladungen“, wo „Einladung annehmen“ die Einladung annimmt und „Sammlung öffnen“ die Sammlung öffnet.",
            "Akzeptierte Sammlungen erscheinen im Abschnitt „Geteilte Sammlungen“ der Seitenleiste, mit dem Namen des Inhabers und der Sitzungsanzahl.",
            "Im öffentlichen Sammlungs-Viewer wird jemand, der per Einladung kommt, mit dem Badge „Mit dir geteilt“ markiert.",
            "Eine geteilte Sammlung ist ausgesetzt, solange das Pro-Abonnement des Inhabers inaktiv ist. In der Seitenleiste zeigt sie dann ein „Ausgesetzt“-Badge und lässt sich nicht öffnen, und die Sammlungsseite zeigt „Sammlungszugriff ausgesetzt“ mit dem Hinweis, dass der Zugang automatisch wieder aufgenommen wird, wenn Pro wiederhergestellt ist.",
          ],
        },
        {
          heading: "Markdown für Agenten",
          paragraphs: [
            "Die .md-Projektion einer Sitzung enthält Metadaten, Screenshot-Referenzen, Locators, Agent-Ergebnisse und den Review-Verlauf. Projekt- und Sammlungsprojektionen fassen ihre Sitzungen zusammen. Abgelaufene oder nicht verfügbare geteilte Daten liefern eine not-found-Antwort statt privater Kontodetails.",
          ],
        },
        {
          heading:
            "Die öffentliche Markdown-Projektion kopieren und wissen, was sie preisgibt",
          paragraphs: [
            "Jede Sitzung, jedes Projekt und jede Collection hat eine unlisted Seite und eine Markdown-Kopie. Copy Markdown legt diesen Text in die Zwischenablage, und jede Sitzungskarte öffnet den eigenen Viewer. Ein fehlender oder ungültiger Link zeigt eine not-found-Seite statt Inhaber-E-Mail, Plan oder anderen Kontofeldern.",
            "Sitzungs-Markdown enthält das Handoff-Bundle plus Agent-Ergebnisse und Pin-Reviews. Projekt- und Collection-Markdown listen jede verschachtelte Sitzung mit Seiten-URL, Pin-Kommentaren, `pinId` und Locators. Screenshot-Zeilen erscheinen nur, wenn der Inhaber die Screenshot-Zustellung zulässt. Jede Person, die den Link öffnen kann, kann kopieren, was sie sieht; eine unlisted URL ist daher keine Autorisierung.",
          ],
          bullets: [
            "Bevor du einen Projekt- oder Collection-Link versendest, öffne Copy Markdown einmal und prüfe, dass jede verschachtelte Sitzung, jeder Pin-Kommentar und jede Screenshot-Zeile zur Veröffentlichung geeignet ist.",
            "Deaktiviere die Screenshot-Zustellung im Inhaberkonto, wenn das geteilte Markdown Bild-URLs auslassen soll.",
            "Wenn ein geteilter Pfad not found anzeigt, behandle den Link als nicht mehr vorhanden oder ungültig; diese Seite fügt keine privaten Kontodetails hinzu.",
          ],
        },
      ],
    },
    "where-data-lives": {
      title: "Wo deine Daten liegen",
      summary:
        "Lokale Dateien, Cloud-Persistenz, Browser-Einstellungen und öffentliche Projektionen voneinander trennen.",
      sections: [
        {
          heading: "Lokale Grenze",
          paragraphs: [
            "Lokale Screenshots und der Verlauf bleiben auf diesem Computer. Browser-Einstellungen wie Ansicht, Sprache, Theme und Zustelloptionen bleiben in diesem Browser, sofern eine angemeldete Funktion sie nicht ausdrücklich synchronisiert.",
          ],
        },
        {
          heading: "Cloud-Grenze",
          paragraphs: [
            "Cloud-Kontodatensätze, Capture-Metadaten und Bilder werden im gehosteten Dienst gespeichert. Stripe verarbeitet die Abrechnung, und der E-Mail-Dienst sendet Anmeldecodes. Die Seite Subprocessors ist die aktuelle Liste der externen Dienstrollen.",
          ],
        },
        {
          heading: "Deine Daten zwischen der lokalen App und Pinar Cloud verschieben",
          paragraphs: [
            "Einstellungen → Daten verschiebt Aufnahmen zwischen den beiden Speichern. In der lokalen App lädt „Daten exportieren“ einen .zip mit deinen Projekten, Collections, Captures und Screenshots herunter. In Pinar Cloud übernimmt „Aus der lokalen App importieren“ diese Datei: Wähle sie mit „Datei wählen“, folge dem Fortschritt pro Sitzung und stoppe jederzeit mit „Import abbrechen“. Wenn der Import endet, berichtet Pinar das Ergebnis, einschließlich teilweiser Importe und Dateien, die kein Pinar-Export sind.",
          ],
          bullets: [
            "Der erneute Import desselben Exports aktualisiert das bereits Importierte, statt es zu duplizieren.",
            "Siehe [Wo deine Daten liegen](/help/privacy/where-data-lives).",
          ],
        },
        {
          heading: "Prüfen, welcher Speicher jede Capture tatsächlich hält",
          paragraphs: [
            "Lokale Screenshots werden als PNG-Dateien gespeichert, und der Sitzungsverlauf bleibt auf diesem Computer. Theme ist eine reine Browser-Einstellung im Tab Interface. Sprache und die Schalter für Capture-Zustellung leben im selben Einstellungsdialog; ein angemeldetes Cloud-Konto kann diese Zustelloptionen im gehosteten Workspace behalten.",
            "Gehostete Captures halten Metadaten und Bilder im Cloud-Dienst. Unlisted Viewer und Markdown-Kopien sind ohne Workspace-Sitzung verfügbar. E-Mail-Anmeldecodes laufen ab, und das Formular verrät nicht, ob ein Konto existiert. Die Seite Subprocessors nennt die aktuellen gehosteten Anbieter, und Pinar erhält keine vollständigen Kartendaten. Aktuelle Richtlinienversionen sind auf den Rechtsseiten veröffentlicht.",
          ],
          bullets: [
            "Wenn der lokale Verlauf nicht geöffnet werden kann, stellt Pinar auf diesem Computer einen nutzbaren Katalog wieder her, statt abzustürzen.",
            "Öffne einen gehosteten Screenshot von seiner Freigabeseite oder dem Markdown-Viewer; ein fehlendes Bild zeigt not found statt Kontodetails.",
            "Bestätige in den Einstellungen das Interface-Theme lokal und unterscheide dann die Capture-Zustellschalter von den cloud-synchronisierten Zustelloptionen, wenn du angemeldet bist.",
          ],
        },
      ],
    },
    "automatic-sanitization": {
      title: "Automatische Bereinigung",
      summary:
        "Sieh, welche URL-, DOM-, Zugangsdaten- und Inline-Bilddaten Pinar vor der Übergabe oder Speicherung entfernt.",
      sections: [
        {
          heading: "Sensible Felder und URLs",
          paragraphs: [
            "Pinar schwärzt Passwort-, Zahlungs-, Token- und OTP-Felder, entfernt URL-Fragmente und streicht bekannte sensible Query-Keys wie access_token, api_key, auth, password, secret, token und jwt. Weitere Query-Key-Namen kannst du in den Erweiterungseinstellungen hinzufügen.",
          ],
        },
        {
          heading: "Strukturierte Übergabe",
          paragraphs: [
            "Der Visual-Context-Parser akzeptiert unterstützte Schemaversionen und schwärzt interne Parse-Fehler, statt Rohgeheimnisse offenzulegen. Inline-Screenshot-Daten werden aus Textübergaben entfernt; das Bundle verwendet stattdessen einen begrenzten Pfad oder eine URL-Referenz.",
          ],
        },
        {
          heading: "Schwärzungsbericht und verworfene Inline-Bilder beobachten",
          paragraphs: [
            "Pinar schwärzt Passwort-, Zahlungs-, Token- und Einmalcode-Felder und bereinigt anschließend die Seiten-URL. Bekannte geheimnisartig wirkende Query-Werte werden durch [redacted] ersetzt. Zusätzliche Namen, die du in den Einstellungen hinzufügst, werden einbezogen. Übereinstimmende Teilzeichenfolgen werden auch aus Titel, Beschreibung, URL und Pins entfernt.",
            "Der kopierte Visual-Context-Block behält `captureId`, auch wenn der Rest der Nutzlast nicht geparst werden kann. Inline-Screenshot-Bytes werden aus dem Text-Bundle entfernt, sodass die Kopie stattdessen einen Dateipfad oder eine Viewer-URL behält. Konnten einige Bereiche nicht geprüft werden, enthält das Einfügen eine Privacy-Warnung.",
          ],
          bullets: [
            "Lies nach einem Kopieren die Privacy-Warnungen im Einfügen; einige Bereiche können als nicht geprüft markiert sein.",
            "Füge zusätzliche Query-Key-Namen als kommagetrennte, leerzeichengetrennte oder semikolongetrennte Tokens hinzu; der Abgleich erfolgt unabhängig von der Groß-/Kleinschreibung.",
            "Wenn eingefügtes Übergabe-JSON weiterhin eine data:-Screenshot-URL enthält, erfasse erneut, damit das Text-Bundle stattdessen einen Pfad oder eine Viewer-URL behält.",
          ],
        },
      ],
    },
    "local-security-and-recovery": {
      title: "Lokale Sicherheit und Wiederherstellung",
      summary:
        "Verstehe Capability-Token, vertrauenswürdige Origins, lokale Migrationen und die sichere Startwiederherstellung.",
      sections: [
        {
          heading: "Lokales API-Vertrauen",
          paragraphs: [
            "Die lokale API akzeptiert Loopback und den veröffentlichten Erweiterungs-Origin und prüft anschließend ein Capability-Geheimnis, das mit restriktiven Dateiberechtigungen gespeichert ist. Die Token-Rotation hält das vorherige Geheimnis 24 Stunden gültig, damit aktive Prozesse den neuen Wert übernehmen können; der Widerruf entfernt die Datei und erzwingt eine erneute Autorisierung.",
          ],
        },
        {
          heading: "Sichere Wiederherstellung",
          paragraphs: [
            "Ein veraltetes Tray-PID-Lock wird ersetzt, eine laufende Instanz bleibt unberührt. Stopp und Neustart nutzen zuerst den graceful Pfad des Helpers; unter macOS wird ein festhängender Listener erst beendet, nachdem er über die Wartezeit hinaus responsive bleibt. Beschädigtes Fallback-History-JSON wird auf ein leeres Schema mit geschütztem Personal und Inbox zurückgesetzt. Legacy-Screenshots unter einem verschachtelten shots/shots-Pfad werden migriert, ohne Namenskonflikte zu überschreiben.",
          ],
        },
        {
          heading:
            "Das Capability-Geheimnis vorlegen und einen beschädigten lokalen Store wiederherstellen",
          paragraphs: [
            "Der lokale Workspace akzeptiert nur die Pinar-Anwendung und die offizielle Erweiterung. Die Rotation hält das vorherige Geheimnis lange genug gültig, damit laufende Prozesse nachziehen können; der Widerruf erzwingt eine neue Autorisierung.",
            "Läuft bereits eine andere Pinar-Instanz, bleibt diese Instanz an Ort und Stelle. Verschachtelte Screenshot-Ordner werden migriert, ohne Namenskonflikte zu überschreiben. Wenn der lokale Verlauf nicht geöffnet werden kann, stellt Pinar ein nutzbares Projekt Personal und Inbox wieder her, statt abzustürzen.",
          ],
          bullets: [
            "Nutze weiter die offizielle Erweiterung und die Pinar-Anwendung; andere Sites können nicht mit dem lokalen Workspace sprechen.",
            "Nachdem du den lokalen Zugriff widerrufen hast, starte Pinar neu, damit der Workspace sich erneut autorisieren kann.",
            "Wenn der lokale Verlauf nicht geöffnet werden kann, erwarte ein wiederhergestelltes Projekt Personal und Inbox statt eines Absturzes.",
          ],
        },
      ],
    },
    "telemetry-and-policies": {
      title: "Telemetrie, Einwilligung und Richtlinien",
      summary:
        "Verstehe optionale Telemetrie, die Annahme des gehosteten Dienstes und die Softwarelizenz für die lokale Nutzung.",
      sections: [
        {
          heading: "Closed-Loop-Metriken",
          paragraphs: [
            "Loop-Metriken sind aus, sofern du nicht opt-in aktivierst. Wenn deaktiviert, werden Übermittlungen verworfen. Wenn aktiviert, lässt der Sanitizer operative Events, duration, agent und Relocation-Confidence zu, lehnt jedoch Kommentare, Titel, URLs, DOM-Pfade, Selektoren, Screenshots, Markup und Rohinhalte ab.",
          ],
        },
        {
          heading: "Einwilligung und Lizenz",
          paragraphs: [
            "Remote-Persistenz und Checkout erfassen die Annahme der aktuellen Terms, Privacy Policy und Acceptable Use Policy. Die Desktop-Anwendung, der lokale Helper und die Browser-Erweiterung in Distributionen, die die Pinar Software License enthalten, unterliegen dieser Softwarelizenz, verfügbar unter /legal/eula; die lokale Nutzung bleibt kostenlos, benötigt kein Cloud-Konto, und der Quellcode ist unter der Lizenz FSL-1.1-MIT öffentlich (siehe LICENSE); Lizenzgeber ist DJALMAJR LTDA, und jedes Release wird zwei Jahre nach seiner Veröffentlichung zur MIT-Lizenz. Frühere Kopien und der erfasste Code sowie die Drittanbieter-Komponenten behalten die Lizenzrechte bei, die sie erhalten haben. Die Softwarelizenz greift nicht rückwirkend für frühere Berechtigungen, und Pinar Cloud hat eigene Terms. Retention, Refunds und Subprocessors haben gesonderte veröffentlichte Dokumente.",
          ],
        },
        {
          heading:
            "Opt-in-Payloads und den veröffentlichten Richtliniensatz prüfen",
          paragraphs: [
            "Loop-Metriken bleiben aus, sofern du nicht opt-in aktivierst. Wenn aktiviert, werden nur operative Events gesendet. Kommentare, Titel, URLs, Selektoren, Screenshots und ähnliche Inhalte werden abgelehnt.",
            "Checkout und die Remote-Registrierung für Free erfassen angenommene Richtlinienversionen. Terms, Privacy, Acceptable Use, Retention, Refunds, die Pinar Software License unter https://pinar.dev/legal/eula, den historischen Lizenzhinweis unter https://pinar.dev/legal/fair-source und Subprocessors sind unter https://pinar.dev/legal/ veröffentlicht. Rein lokale Nutzung, die den gehosteten Dienst nie kontaktiert, braucht kein gehostetes Konto. Fragen gehen an contact@pinar.dev oder contato@pinar.dev.",
          ],
          bullets: [
            "Lass Loop-Metriken deaktiviert, sofern du nicht opt-in willst; eine deaktivierte Einstellung überträgt keinen Batch.",
            "Öffne vor gehosteter Persistenz oder Checkout Terms, Privacy und Acceptable Use unter https://pinar.dev/legal/terms, /privacy und /acceptable-use.",
            "Lies die einschlägige Softwarelizenz, bewahre die früheren Kopien und den Drittanbieter-Komponenten zugewiesenen Rechte auf und finde die aktuelle Anbieterliste unter https://pinar.dev/legal/subprocessors.",
          ],
        },
      ],
    },
  },
} satisfies HelpLocale;

export default locale;

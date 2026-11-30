import type { ReleaseLocale } from "../release-content";

const locale = {
  ui: {
    allReleases: "Alle Versionen",
    backToReleases: "Zurück zu den Versionen",
    firstRelease: "Dies ist die erste Version",
    historyDescription:
      "Öffnen Sie den Verlauf, um jedes veröffentlichte Tag zu sehen.",
    latestRelease: "Sie sind auf dem neuesten Stand",
    metaDescription: "Offizielle Hinweise zu jeder getaggten Pinar-Version.",
    next: "Weiter",
    pageDescription:
      "Jeder Hinweis gehört zu einer veröffentlichten oder für die nächste Veröffentlichung vorbereiteten Version, ohne themenfremde Arbeit zu vermischen.",
    pageTitle: "Neuigkeiten in Pinar",
    previous: "Zurück",
    releaseNavigation: "Versionsnavigation",
    releaseNotFound: "Version nicht gefunden",
    releaseNotFoundDescription:
      "Diese Version steht nicht im veröffentlichten Verlauf.",
    upcomingRelease: "Nächste Version · noch nicht veröffentlicht",
    viewDetails: "Details anzeigen",
    whatChanged: "Was sich geändert hat",
  },
  releases: {
    "v0.11.2": {
      changes: {
        "release-integration-checks": {
          description:
            "Die Tests für eine Version laufen einmal im Integrations-Pull-Request, bevor die Änderungen den Hauptbranch erreichen.",
          title: "Versionsprüfungen vor dem Merge",
        },
        "test-directory-cleanup": {
          description:
            "Installations- und Browsertests entfernen die temporären Verzeichnisse, die sie selbst erstellen. Schlägt ein Test fehl, bleiben die Diagnosedateien erhalten.",
          title: "Aufräumen nach automatisierten Tests",
        },
      },
      summary:
        "Dieses Update verbessert die Prüfungen vor der Freigabe und das Aufräumen temporärer Dateien nach automatisierten Tests.",
      title: "Wartungsupdate",
    },
    "v0.11.1": {
      changes: {
        "desktop-release-windows": {
          description:
            "Aktualisiere die App auf macOS, Windows oder Linux, um die Änderungen aus v0.11.0 auf dem Desktop zu bekommen; diese Version behebt den Fehler im Build des Windows-Installers, der die Desktop-Veröffentlichung von v0.11.0 verhindert hat.",
          title: "Desktop-Apps für macOS, Windows und Linux",
        },
      },
      summary:
        "Die Apps für macOS, Windows und Linux sind jetzt mit allem veröffentlicht, was in v0.11.0 angekündigt wurde; diese Version behebt den Fehler im Build des Windows-Installers, der die Desktop-Veröffentlichung von v0.11.0 verhindert hat.",
      title: "Die Änderungen aus v0.11.0, jetzt auf deinem Desktop",
    },
    "v0.11.0": {
      changes: {
        "public-source-licensing": {
          description:
            "Der Quellcode ist unter github.com/zommehq/pinar veröffentlicht und steht unter der Functional Source License, Version 1.1, MIT Future License (FSL-1.1-MIT): Es ist öffentlich verfügbarer Quellcode, der zwei Jahre nach jeder Version in die MIT-Lizenz konvertiert. Pinar Cloud verlangt jetzt eine neue Annahme der Bedingungen von 2026-11-27. Die Installationsskripte prüfen das Release-Manifest und die SHA-256 jedes Artefakts, bevor etwas installiert oder ausgeführt wird.",
          title: "Der Quellcode von Pinar ist öffentlich",
        },
        "assistant-code-mode": {
          description:
            "Mit PINAR_ASSISTANT_CODE_MODE=on steuert der Assistent seine Werkzeuge über den Code-Mode, und der lokale MCP verwendet ihn jetzt als Standard: Der Katalog listet nur pinar.search und pinar.execute, Agenten schreiben JavaScript mit bis zu 50 Schreibversuchen pro Ausführung (Schreibvorgänge wirken sofort und sind nicht transaktional; das Ergebnis zählt die erfolgreichen Schreibvorgänge), jede Ausführung ist auf ein Skript mit 20.000 Zeichen und 128 Host-Aufrufe begrenzt, und ein fehlschlagendes Skript liefert einen Fehler mit Status, Code, Schreibvorgängen und Host-Aufrufen statt eines erfolgreichen Ergebnisses. Dieselben zwei Werkzeuge stehen in Pinar Cloud mit PINAR_MCP_CODE_MODE=on zur Verfügung; mit PINAR_MCP_CODE_MODE=off kehrt der klassische Katalog zurück.",
          title: "Code-Mode im Assistenten und im MCP",
        },
        "assistant-sequence-cards": {
          description:
            "Fragen und Bestätigungen stapeln sich nicht mehr auf einem einzigen Eingabefeld: Der Assistent fragt eine nach der anderen, mit Zähler (Schritt n von m), vorheriger und nächster Navigation, Überspringen und freiem Text, sodass du die Liste eine Karte nach der anderen durcharbeitest.",
          title: "Fragen und bestätigen Schritt für Schritt",
        },
        "assistant-history-polish": {
          description:
            "Wiedergespielte Züge behalten den Fragen-Text, der Verlauf zeichnet auf, ob ein Karten-Text vom Modell geschrieben wurde oder ein Fallback ist, statt ihn zu verwerfen, ein GFM-lastiger Einleitungstext dupliziert die Frage nicht mehr, und eine Antwort, die einen Vorschlag behauptet, den der Zug nicht erstellt hat, wird unter der Antwort gekennzeichnet. Der Prompt fragt jetzt die Auswahl als Karte (nicht als Text-Optionen), behält eine Rückfrage und die anschließende Bestätigung im Verlauf und antwortet am letzten Schritt eines Zuges ohne Werkzeuge; seine Nachrichten richten sich am Promptfeld aus, die Tonne hat eine eigene Hover-Fläche, und die OpenAI-Fallback-Kette bekommt ein weiteres Modell.",
          title: "Ein treuerer Assistent",
        },
        "ai-settings-model-list": {
          description:
            "Die KI-Einstellungen bieten die Modelle deines Endpunkts als Liste mit freiem Text als Alternative. Modelle werden nach Typ gefiltert (ein Sprachmodell für den Assistenten, ein Transkriptionsmodell für die Stimme), unbekannte Typen verbergen ein Modell nicht mehr in den Feldern, und das Speichern von „Deaktiviert“ bestätigt, dass die KI aus ist, ohne nach einem Schlüssel zu fragen. Wenn du ohne zu testen speicherst, behauptet die Bestätigung keine getestete Verbindung mehr. Lokale Aufrufe an den OpenCode Go-Endpunkt senden jetzt den Sitzungs-Header, sodass Chat, Transkription, Modell-Liste, Verbindungstests und Beschreibungen der Pin-Bilder dort funktionieren.",
          title: "Eine Modellliste, die zum Endpunkt passt",
        },
        "voice-recording-bar": {
          description:
            "Der Pin-Kommentar-Editor zeigt jetzt die Aufnahmeleiste mit Welle und verstrichener Zeit im Verhältnis zum Limit („Ns / 120s“), wie in der Erweiterung, und die Anzeige schaltet sich sauber ab, wenn die Aufnahme endet.",
          title: "Eine Sprachleiste, die zur Erweiterung passt",
        },
        "cloud-shot-privacy": {
          description:
            "Ein Screenshot wird jetzt nur der Sitzung geliefert, die ihn erstellt hat: Der Cache auf Links ist privat, der Server baut die Screenshot-URL zusammen, und Pinar Cloud vertraut weder der vom Client angegebenen Shot-ID noch der Byte-Größe. Bild-404s und token-authentifizierte Lesezugriffe landen nicht mehr im Cache, und jede Sitzung reserviert ihre ID atomar, bevor auf ihr Bild zugegriffen wird.",
          title: "Cloud-Screenshots bleiben ihren Sitzungen privat",
        },
        "local-collections-api": {
          description:
            "Der lokale Server beantwortet jetzt GET /api/collections/:id, sodass Skripte und Werkzeuge eine Sammlung abrufen können, statt nur blind zu listen oder zu erstellen. Die CLI und die Tray-App heften den Bind des lokalen Servers außerdem an 127.0.0.1, selbst wenn die Umgebung HOST oder NITRO_HOST exportiert, damit er nur von der eigenen Maschine aus erreichbar bleibt. Bei einer selbst gehosteten EdgeR-Installation nimmt der Installer jetzt die Hosts hinter AI_BASE_URL und S3_ENDPOINT (nur https, ohne Duplikate) in die allowNet-Egress-Liste des eingesetzten Manifests auf.",
          title: "Sammlungen lokal lesen, mit engeren Server-Hosts",
        },
      },
      summary:
        "Der Assistent fragt und bestätigt jetzt Schritt für Schritt, bleibt im Verlauf treu und antwortet sogar am Limit. Der lokale MCP läuft jetzt standardmäßig im Code-Mode, und Pinar Cloud bietet ihn mit PINAR_MCP_CODE_MODE=on; die KI-Einstellungen bieten eine gefilterte Modellliste, die Sprachleiste entspricht der Erweiterung, Cloud-Screenshots bleiben ihren Sitzungen privat und der Quellcode von Pinar ist jetzt öffentlich unter FSL-1.1-MIT — mit einer neuen Annahme in Pinar Cloud.",
      title:
        "Ein Assistent, der in Schritten fragt, Code-Mode im MCP und Pinar mit öffentlichem Quellcode",
    },
    "v0.10.1": {
      changes: {
        "assistant-history-view": {
          description:
            "Der Gesprächsverlauf füllt das Assistenten-Panel aus, mit Zurück, einer Hervorhebung des aktuellen Gesprächs und Lade-, Leer- und Neuversuchszuständen.",
          title: "Verlauf in seiner eigenen Ansicht öffnen",
        },
        "assistant-history-preservation": {
          description:
            "Dein Entwurf, deine Leseposition und die Antwort in Bearbeitung bleiben erhalten, während der Verlauf offen ist. Escape schließt die Löschbestätigung getrennt vom Verlauf, auch auf schmalen Bildschirmen.",
          title: "Zurückkehren, ohne deinen Platz zu verlieren",
        },
      },
      summary: "Blättere durch die Gespräche, ohne die aktuelle Antwort zu verdrängen.",
      title: "Der Gesprächsverlauf in seiner eigenen Ansicht",
    },
    "v0.10.0": {
      changes: {
        "assistant-batches": {
          description:
            "Der Assistent fasst Verschiebungen von Sitzungen und Löschungen von Sammlungen in einem einzigen Vorschlag zusammen. Öffne die vollständige Liste, filtere sie und entferne Elemente, bevor du bestätigst. Wenn du die Auswahl änderst, entsteht ein neuer Vorschlag, der nicht ausgeführt wird. Das Löschen von Sammlungen belässt ihre Sitzungen und Pins im Posteingang.",
          title: "Einen Stapel prüfen und ein einziges Mal bestätigen",
        },
        "assistant-batch-results": {
          description:
            "Jeder Stapel zeigt den Fortschritt und das Ergebnis seiner Elemente. Wenn einige Elemente fehlschlagen, kannst du einen neuen Vorschlag für die klar fehlgeschlagenen oder noch nicht versuchten Elemente vorbereiten, ohne die erfolgreichen zu wiederholen. Rückgängig machen bleibt für abgeschlossene Verschiebungen verfügbar. Wenn ein Ergebnis unsicher ist, überprüfe es, bevor du es erneut versuchst; es wird nicht als automatischer Neuversuch angeboten.",
          title: "Fortschritt verfolgen und Teilergebnisse prüfen",
        },
        "assistant-response-order": {
          description:
            "Die Vorschlagskarten erscheinen vor der vollständigen Erklärung, auch während der Assistent noch schreibt. Du kannst einen fertigen Vorschlag bestätigen, während der Text weiterläuft. Wenn du die Antwort stoppst, bleibt ein bereits vorbereiteter Vorschlag verfügbar, und deine gewählte Scrollposition wird beibehalten.",
          title: "Die Erklärung nach den Vorschlagskarten lesen",
        },
        "capture-export-order": {
          description:
            "Der kopierte Sitzungskontext listet seine Aufnahmen in der Erstellungsreihenfolge auf und hält den zugehörigen Seitentext, die Pins und die Viewer-Referenzen zusammen. Die Kennungen von Aufnahmen und Pins bleiben erhalten.",
          title: "Aufnahmen in der Erstellungsreihenfolge kopieren",
        },
      },
      summary:
        "Stapel ein einziges Mal prüfen und bestätigen, jedes Ergebnis verfolgen und die Erklärung nach den Vorschlagskarten lesen. Kopierte Aufnahmen behalten ihre Erstellungsreihenfolge.",
      title: "Eine Bestätigung pro Stapel",
    },
    "v0.9.8": {
      changes: {
        "macos-install-launcher": {
          description:
            "Die verteilte macOS-App enthält jetzt den normalen Launcher, sodass das nächste Öffnen nach dem Beenden von Pinar normal funktioniert. Der Installer, ausgeführt aus einem Checkout, verlangt zuerst, dass Pinar beendet wird, bevor er es ersetzt, wenn es läuft, und nach dem Starten prüft er, ob die erwartete Version tatsächlich gestartet wurde; wenn nicht, zeigt er an, was er gefunden hat, anstatt Erfolg vorzutäuschen.",
          title: "Die macOS-App öffnet sich wieder normal und der Installer prüft die neue Version",
        },
        "agent-session-start": {
          description:
            "Im Pinar-Repository zeigt der Start einer neuen Agentensitzung keinen Fehler mehr von einem Projekthook, der auf ein Skript zeigte, das nicht mehr existiert. Pinar startet den lokalen Server weiterhin wie zuvor.",
          title: "Agentensitzungen im Pinar-Repository starten ohne den alten Hook-Fehler",
        },
      },
      summary:
        "Die verteilte macOS-App enthält jetzt den normalen Launcher, sodass Beenden und erneutes Öffnen normal funktionieren. Der Installer, ausgeführt aus einem Checkout, verlangt zuerst, dass Pinar beendet wird, und prüft, ob die neue Version tatsächlich gestartet wurde. Im Pinar-Repository starten neue Agentensitzungen ohne den alten Hook-Fehler.",
      title: "Eine macOS-App, die sich wieder normal öffnet, ein Installer, der die neue Version prüft, und Agentensitzungen ohne den alten Fehler",
    },
    "v0.9.7": {
      changes: {
        "collection-access": {
          description:
            "Freigabelinks und Mitwirkende nutzen einen einzelnen Dialog mit Platzhaltern beim Laden, klaren Leerzuständen und responsiven Karten. Veröffentlichte Links halten die Aktionen Kopieren und Widerrufen zusammen.",
          title: "Sammlungszugriff in einem einzigen Dialog verwalten",
        },
        "assistant-state": {
          description:
            "Die Schaltfläche in der Kopfzeile bleibt hervorgehoben, solange der Assistentenbereich geöffnet ist, auch wenn sich der Zeiger entfernt.",
          title: "Sehen, wann der Assistent geöffnet ist",
        },
        "pricing-clarity": {
          description:
            "Das regionale Preisschild steht bei dem Pro-Angebot, und die Testdetails und der Planvergleich sind leichter lesbar. Preise und Testregeln bleiben unverändert.",
          title: "Regionale Preise und Testdetails finden",
        },
        "agent-connections": {
          description:
            "Ältere MCP-Sitzungen funktionieren weiter, wenn Anfragen einen anderen Serverprozess erreichen. Die Verbindungslimits werden fair zwischen den Konten geteilt.",
          title: "Agentenverbindungen über Prozesse hinweg am Laufen halten",
        },
        "desktop-updates": {
          description:
            "Die Veröffentlichung von Updates lehnt ein macOS- oder Windows-Manifest ab, dessen Version vom Release-Tag abweicht, bevor Dateien gesendet werden. Lokale Vorabversionen werden gegen ihre eigene Produktversion geprüft.",
          title: "Desktop-Update-Versionen vor der Veröffentlichung prüfen",
        },
        "legal-links": {
          description: "Die Adresse /legal führt jetzt direkt zu den Nutzungsbedingungen.",
          title: "Bedingungen von der rechtlichen Adresse öffnen",
        },
      },
      summary:
        "Das Teilen von Sammlungen und die Verwaltung der Mitwirkenden haben klarere Lade- und Leerzustände. Die Assistenten-Schaltfläche bleibt hervorgehoben, solange der Assistentenbereich geöffnet ist, die Preisdetails lassen sich leichter finden, die Agentenverbindungen sind zuverlässiger und die Metadaten der Desktop-Updates werden vor der Veröffentlichung geprüft.",
      title: "Klarerer Sammlungszugriff und sicherere Desktop-Updates",
    },
    "v0.9.6": {
      changes: {
        "assistant-stop": {
          description:
            "Wenn du den Assistenten stoppst, endet die Antwort jetzt auch auf dem Server, statt weiterzulaufen und die Unterhaltung zu blockieren. Die bisherige Antwort bleibt erhalten und wird als gestoppt markiert. Öffnest du eine Unterhaltung mit laufender Antwort erneut, siehst du, dass der Assistent noch antwortet.",
          title: "Stopp beendet die Antwort auch auf dem Server",
        },
        "assistant-preferences": {
          description:
            "Der Web-Assistent in Pinar Cloud kann Änderungen an deinen Einstellungen vorschlagen. Der Vorschlag zeigt jede geänderte Einstellung mit altem und neuem Wert zur Bestätigung an. Du kannst die Änderung rückgängig machen. Im lokalen Assistenten ist diese Funktion nicht verfügbar.",
          title: "Einstellungsänderungen in Pinar Cloud bestätigen und rückgängig machen",
        },
        "api-key-scope-picker": {
          description:
            "Unter Einstellungen → API-Schlüssel kannst du beim Erstellen Lesen, Inhalte verwalten, Vollständig oder Benutzerdefiniert wählen. Bei Benutzerdefiniert wählst du Lesen und Schreiben für jede Ressource. Die Liste zeigt das Berechtigungsprofil oder die Anzahl der Scopes sowie den Schlüssel, der den jeweiligen Schlüssel erstellt hat. Im Verlauf stehen Erstellung und Widerruf.",
          title: "Scopes für API-Schlüssel in den Einstellungen auswählen",
        },
        "cloud-mcp-account-tools": {
          description:
            "Mit den passenden Scopes können API-Schlüssel über Pinar Cloud MCP untergeordnete Schlüssel erstellen, auflisten und widerrufen, Mitwirkende an Sammlungen auflisten, einladen und deren Zugriff widerrufen, Freigaben auflisten sowie Zustellpräferenzen lesen und ändern. Untergeordnete Schlüssel dürfen weder mehr Zugriff noch ein späteres Ablaufdatum als ihr übergeordneter Schlüssel haben. Ein Widerruf gilt auch für dessen untergeordnete Schlüssel; Schlüsselaktionen werden im Audit-Verlauf erfasst. Pro Konto sind 20 Einladungen pro Stunde erlaubt, und nur die eingeladene Person kann annehmen. Der Web-Assistent kann Freigaben, Einstellungen und Mitwirkende lesen, aber keine Schlüssel verwalten oder Mitwirkende einladen.",
          title: "Mehr Kontowerkzeuge über Pinar Cloud MCP",
        },
        "sign-in-errors": {
          description:
            "Anmeldefehler erscheinen jetzt auf der Website, im Formular ohne JavaScript und in der Erweiterung in deiner Sprache. Ein falscher Code erhält unabhängig von seinem Zustand dieselbe Antwort. Wurde die Erweiterung nicht aus einer offiziellen Quelle installiert, erklärt sie die Neuinstallation aus dem Chrome Web Store.",
          title: "Anmeldefehler in deiner Sprache",
        },
        "security-hardening": {
          description:
            "Öffentliche Freigabelinks zeigen nur Einträge der Person, die sie geteilt hat. Dein gespeicherter KI-Anbieterschlüssel wird nur an die Adresse gesendet, für die er gespeichert wurde. Die Erweiterung bleibt beim lokalen Pinar, das seine Identität nachgewiesen hat, statt einen anderen Prozess auf einem benachbarten Port zu verwenden. Wird der Anbieterschlüssel entfernt, schaltet sie das Mikrofon ab. Zu große Sprachuploads werden vor dem Einlesen abgelehnt.",
          title: "Sicherere Freigaben, gespeicherte Schlüssel und Spracheingabe",
        },
        "desktop-downloads": {
          description:
            "Wenn du v0.9.5 oder älter nutzt, kommt dieses Update nicht automatisch: Installiere die App einmal mit dem Installationsskript oder dem Installationsprogramm von pinar.dev neu; danach funktionieren automatische Updates wieder. Desktop-Downloads und automatische Updates kommen jetzt von releases.pinar.dev. Die Windows-App nutzt die neue Bun-Laufzeit und erkennt ihre eigene laufende Instanz zuverlässiger.",
          title: "Desktop-Updates erfordern eine einmalige Neuinstallation",
        },
      },
      summary:
        "Stopp beendet die Antwort jetzt auch auf dem Server, in Pinar Cloud lassen sich Einstellungen nach Bestätigung ändern und rückgängig machen, und API-Schlüssel erhalten eine Scope-Auswahl und einen Verlauf. Cloud MCP bietet mehr Kontowerkzeuge, Anmeldefehler erscheinen in deiner Sprache, die Sicherheit wurde verbessert und Desktop-Downloads kommen von releases.pinar.dev. Wenn du v0.9.5 oder älter nutzt, kommt dieses Update nicht automatisch: Installiere die App einmal mit dem Installationsskript oder dem Installationsprogramm von pinar.dev neu; danach funktionieren automatische Updates wieder.",
      title: "Ein Stopp, der wirklich stoppt, API-Schlüssel-Scopes in den Einstellungen und mehr Cloud-MCP-Werkzeuge",
    },
    "v0.9.5": {
      changes: {
        "sign-in-without-js": {
          description:
            "Die Anmeldung mit einem Code per E-Mail funktioniert auch dann, wenn die Seite nicht vollständig lädt, etwa in einem älteren Browser, bei langsamer Verbindung oder blockiertem JavaScript. Formulare werden direkt abgeschickt und die Seite zeigt anschließend den nächsten Schritt oder die Fehlermeldung. Deine E-Mail-Adresse erscheint nicht in der Seitenadresse.",
          title: "Per E-Mail anmelden, auch wenn die Seite nicht vollständig lädt",
        },
        "api-keys": {
          description:
            "In den Einstellungen heißt „Agentenzugriff“ jetzt „API-Schlüssel“: Derselbe Schlüssel funktioniert für Agenten über MCP und für API-Integrationen. Beim Erstellen kannst du „Ohne Ablaufdatum“ oder ein beliebiges Datum im Kalender wählen, statt wie bisher höchstens 90 Tage.",
          title: "API-Schlüssel mit frei wählbarem Ablaufdatum",
        },
        "api-key-scopes": {
          description:
            "Die Berechtigungen Lesen, Verwalten, Teilen und Vollständig für API-Schlüssel funktionieren jetzt als Scopes für Projekte, Sammlungen, Stapel, Sitzungen, Pins, Kommentare und Freigaben. Bestehende Schlüssel behalten genau ihren bisherigen Zugriff. Im MCP von Pinar Cloud sieht jeder Schlüssel nur die Werkzeuge, die seine Berechtigungen erlauben; mit ?toolsets= in der MCP-Adresse kannst du diese Liste weiter einschränken. Fehler enthalten jetzt einen stabilen Code, den deine Integrationen erkennen können. Neue Schlüssel beginnen mit pinar_ak_; ältere mit pak_ bleiben gültig.",
          title: "API-Schlüssel funktionieren jetzt mit Scopes",
        },
        "voice-web": {
          description:
            "In der Web-App kannst du an einem Pin und im Assistenten einen Sprachkommentar aufnehmen. Wenn du die Aufnahme stoppst, wird der transkribierte Text zur Prüfung ins Eingabefeld eingefügt, ohne automatisch gesendet zu werden.",
          title: "Sprachkommentare in der Web-App aufnehmen",
        },
        "assistant-panel": {
          description:
            "Der Assistentenbereich wurde neu gestaltet: Die Unterhaltung folgt der Antwort, während sie eintrifft, Vorschläge werden zu Schaltflächen und Änderungsvorschläge zeigen die Bestätigung deutlicher. Jede fertige Antwort hat eine Kopieren-Aktion.",
          title: "Die Unterhaltung mit dem Assistenten leichter verfolgen",
        },
        "extension-voice": {
          description:
            "Wenn die Transkriptionsbereinigung in der Erweiterung eingeschaltet ist, wird der bereinigte Text direkt in den Kommentar übernommen, ohne einen zusätzlichen Vorschlagsschritt. Die Option steht im Tab Aufnahme, und während der Aufnahme ersetzt die Stopp-Schaltfläche die Senden-Schaltfläche.",
          title: "Bereinigte Transkription direkt im Kommentar der Erweiterung",
        },
        "windows-tray": {
          description:
            "Unter Windows ersetzt die App im Infobereich einen bereits laufenden lokalen Server mit einer anderen Version, statt an ihn gebunden zu bleiben.",
          title: "Die Windows-App ersetzt einen lokalen Server mit anderer Version",
        },
      },
      summary:
        "API-Schlüssel behalten ihre bestehenden Berechtigungen, die jetzt als Scopes umgesetzt werden, und erhalten ein frei wählbares Ablaufdatum. Die Web-App bekommt Sprachkommentare und einen neu gestalteten Assistentenbereich. Die E-Mail-Anmeldung funktioniert auch bei unvollständig geladener Seite, die Spracheingabe in der Erweiterung wird direkter und die Windows-App ersetzt einen lokalen Server mit anderer Version.",
      title: "API-Schlüssel, Sprachkommentare in der Web-App und zuverlässigere Anmeldung",
    },
    "v0.9.4": {
      changes: {
        "cloud-own-endpoint-removed": {
          description:
            "Pinar Cloud bietet in Einstellungen → KI-Assistent keinen eigenen KI-Endpoint mehr an. Der Assistent, die Sprachtranskription, die schriftlichen Reproduktionsschritte, die Pin-Suche und die automatische Sammlungswahl nutzen immer Pinars KI mit Credits, und „Pinar-Credits verwenden“ erscheint nicht mehr. In Pinar Cloud gespeicherte Endpoints und API-Schlüssel werden mit dieser Version gelöscht. Die lokale App nutzt weiterhin den KI-Endpoint, den du dort konfigurierst.",
          title: "Dein eigener KI-Endpoint verlässt Pinar Cloud",
        },
        "ai-legal-shorter": {
          description:
            "Die Datenschutzerklärung, die Nutzungsbedingungen und die Seite Dienstleister und Unterauftragsverarbeiter beschreiben deinen eigenen Endpoint nicht mehr, und ihr KI-Abschnitt ist kürzer: Für Daten Dritter in dem, was du aufnimmst, bist du der Verantwortliche und für die Rechtsgrundlage zuständig, auch wenn du die KI-Funktionen von Pinar Cloud nutzt, und Pinar verarbeitet diesen Inhalt als Auftragsverarbeiter. Wenn du Pinar Cloud nutzt, stimmst du den aktualisierten Dokumenten erneut zu.",
          title: "Kürzerer KI-Abschnitt in den rechtlichen Dokumenten",
        },
        "mobile-viewer-settings": {
          description:
            "Auf dem Handy wird der Seitenlink im Aufnahme-Viewer in seinem Bereich mit Auslassungspunkten gekürzt und öffnet die Seite wieder, statt unter den Schaltflächen des Viewers zu liegen. In den Einstellungen zeigt jede Zeile Titel und Beschreibung über dem Feld, das die volle Breite einnimmt, und der Speicherhinweis verdeckt die Schaltfläche Speichern nicht mehr. Auf größeren Bildschirmen ändert sich nichts.",
          title: "Seitenlink und Zeilen der Einstellungen auf dem Handy korrigiert",
        },
      },
      summary:
        "Pinar Cloud bietet keinen eigenen KI-Endpoint mehr an, und gespeicherte Schlüssel werden gelöscht. Die rechtlichen Dokumente haben einen kürzeren KI-Abschnitt, mit erneuter Zustimmung für Pinar Cloud. Auf dem Handy funktionieren der Seitenlink im Aufnahme-Viewer und die Zeilen der Einstellungen wieder.",
      title: "Die KI von Pinar Cloud nur noch mit Credits, mit kürzeren KI-Bedingungen",
    },
    "v0.9.3": {
      changes: {
        "collection-create-waits": {
          description:
            "Wenn du im Arbeitsbereich „Neue Sammlung“ öffnest, bevor deine Projekte geladen sind, schließt sich der Dialog nicht mehr, ohne etwas zu erstellen, und der eingegebene Name geht nicht mehr verloren: „Erstellen“ bleibt deaktiviert, bis das Projekt geladen ist, und der Name bleibt im Feld.",
          title: "Neue Sammlung wartet, bis deine Projekte geladen sind",
        },
        "byok-own-address-ignored": {
          description:
            "Ein eigener Endpoint, der mit Pinars eigener Adresse (pinar.dev) gespeichert ist, wird vom Assistenten und den anderen KI-Funktionen nicht mehr verwendet: Diese Anfragen laufen über Pinars KI und verbrauchen Guthaben. Um einen eigenen Endpoint zu nutzen, speichere seine URL in Einstellungen → KI-Assistent.",
          title: "Ein eigener Endpoint mit Pinars Adresse wird nicht mehr verwendet",
        },
      },
      summary:
        "„Erstellen“ im Dialog für eine neue Sammlung wartet, bis deine Projekte geladen sind, und behält den eingegebenen Namen. Ein eigener Endpoint, der mit Pinars Adresse gespeichert ist, wird nicht mehr verwendet, und diese Anfragen laufen über Pinars KI mit Guthaben.",
      title: "Neue Sammlung wartet, bis deine Projekte geladen sind",
    },
    "v0.9.2": {
      changes: {
        "assistant-panel-steps": {
          description:
            "Während der Assistent arbeitet, zeigt der Bereich, was er gerade tut, mit jeder Abfrage als Schritt: Ein erledigter Schritt bekommt ein Häkchen, und ein fehlgeschlagener Schritt zeigt „nicht abgeschlossen“. Sobald die Antwort da ist, klappen die Schritte zu einer Zeile zusammen, etwa „3 Schritte“, die du öffnen kannst. Nach 20 Sekunden ohne Fortschritt sagt der Bereich, dass es länger als üblich dauert. Wenn du eine Antwort stoppst, bleibt das bereits Geschriebene erhalten und wird als „Antwort unterbrochen“ markiert, mit „Erneut versuchen“. Codeblöcke in Antworten haben einen Button zum Kopieren, eine fehlgeschlagene Antwort zeigt „Erneut versuchen“ als Symbol neben der Nachricht, und fehlende Credits zeigen eine eigene Karte mit dem Link zum Kauf.",
          title: "Der Assistent zeigt jeden Schritt und behält unterbrochene Antworten",
        },
        "sidebar-count-cap": {
          description:
            "In der Seitenleiste des Arbeitsbereichs erscheint eine Anzahl von mehr als 999 Sitzungen jetzt als „999+“ und verdeckt weder den Namen noch die Aktionsschaltfläche, auf dem Handy wie auf größeren Bildschirmen. Screenreader lesen weiterhin die vollständige Zahl vor.",
          title: "Anzahlen über 999 erscheinen in der Seitenleiste als 999+",
        },
      },
      summary:
        "Das Assistenten-Panel zeigt jede Abfrage als Schritt, klappt die Schritte zusammen, wenn die Antwort da ist, weist darauf hin, wenn es länger als üblich dauert, und behält eine unterbrochene Antwort mit der Möglichkeit, es erneut zu versuchen. In der Seitenleiste erscheinen Anzahlen über 999 als „999+“.",
      title: "Der Assistent zeigt jeden Schritt und behält unterbrochene Antworten",
    },
    "v0.9.1": {
      changes: {
        "byok-test-before-save": {
          description:
            "In Einstellungen → KI-Assistent testet „Testen und speichern“ die eingegebene URL, den Schlüssel und die Modelle, bevor dein Endpoint in Pinar Cloud gespeichert wird, und speichert nur, wenn mindestens eine Fähigkeit besteht; besteht keine, wird nichts gespeichert und die vorherige Konfiguration bleibt bestehen. „Verbindung testen“ testet den gespeicherten Endpoint erneut, und nur der angeklickte Button zeigt den Fortschritt.",
          title: "Dein eigener Endpoint wird vor dem Speichern getestet",
        },
        "assistant-slow-models": {
          description:
            "Der Assistent beendet eine Antwort nicht mehr nach festen 60 Sekunden: Er wartet, solange das Modell weiter antwortet, und hört nach 1 Minute ohne jede Antwort, nach 3 Minuten im selben Versuch oder nach 4 Minuten insgesamt auf und bietet „Erneut versuchen“ an. Nach einem Fehler bleibt „Wird nachgesehen…“ nicht mehr im Gespräch stehen. Die Assistent-Schaltfläche in der Kopfzeile ist jetzt nur noch das Symbol, ohne Hintergrund.",
          title: "Der Assistent wartet auf ein langsames Modell, das weiter antwortet",
        },
      },
      summary:
        "Dein eigener Pinar-Cloud-Endpoint wird vor dem Speichern getestet, und nur der angeklickte Button zeigt den Fortschritt. Der Assistent wartet auf ein langsames Modell, solange es weiter antwortet, zeigt nach einem Fehler nicht mehr „Wird nachgesehen…“ an, und die Assistent-Schaltfläche in der Kopfzeile ist jetzt nur noch das Symbol.",
      title: "Eigener Endpoint vor dem Speichern getestet und ein Assistent, der auf langsame Modelle wartet",
    },
    "v0.9.0": {
      title: "Dein eigener KI-Endpoint in Pinar Cloud",
      summary:
        "Pro-Konten in Pinar Cloud können einen eigenen KI-Endpoint registrieren, die KI-Fehler von Assistent, Reproduktion und Sprache zeigen jetzt die Ursache mit einer Wahl, die Rechtsdokumente beschreiben diesen Endpoint, mit erneuter Zustimmung für Pinar Cloud, und die Anzahl in der Seitenleiste verdeckt auf dem Handy nicht mehr die Aktionsschaltfläche.",
      changes: {
        "own-ai-endpoint": {
          title: "Dein eigener Endpoint in Pinar Cloud (Pro)",
          description:
            "In Pinar Cloud können Pro-Konten einen eigenen Endpoint in Einstellungen → KI-Assistent registrieren: eine HTTPS-Basis-URL, einen API-Schlüssel und optionale Modelle für Chat, Embeddings und Transkription. Eine Funktion wird von diesem Endpoint beantwortet, ohne Pinar-Cloud-Credits, wenn ihre Fähigkeit den Verbindungstest besteht; eine Funktion, deren Fähigkeit nicht bestanden hat, nutzt weiter die Anbieter von Pinar, mit Credits, mit der Ausnahme der Pin-Suche einer Antwort, die dieser Endpoint beantwortet, die die Vision und Embeddings des Endpoints nutzt, wenn sie bestanden haben, oder nur den Text, wenn nicht. Wenn der Endpoint fehlschlägt, zeigen der Assistent und die schriftlichen Reproduktionsschritte die Ursache mit „Erneut versuchen“ und „Pinar-Credits verwenden“, und die Erweiterung bietet an, dieselbe Sprachaufnahme mit Credits erneut zu senden.",
        },
        "own-endpoint-legal-update": {
          title: "Rechtsdokumente für deinen eigenen Endpoint aktualisiert",
          description:
            "Die Datenschutzerklärung, die Nutzungsbedingungen und die Seite „Service Providers and Subprocessors“ beschreiben jetzt deinen eigenen KI-Endpoint: Du wählst den Anbieter aus und schließt den Vertrag mit ihm, seine Verarbeitung folgt den Bedingungen zwischen dir und ihm, und Pinar leitet deine Anfragen nur an ihn weiter. Die Verarbeitung findet dort statt, wo dieser Anbieter die Daten verarbeitet, möglicherweise außerhalb Brasiliens. Der Anbieter dieses Endpoints ist kein Unterauftragsverarbeiter von Pinar. Wenn du Pinar Cloud nutzt, stimmst du den aktualisierten Dokumenten erneut zu.",
        },
        "sidebar-count-on-phones": {
          title: "Die Anzahl in der Seitenleiste verdeckt auf dem Handy nicht mehr die Aktionsschaltfläche",
          description:
            "Auf dem Handy ist die Aktionsschaltfläche (⋮) der Zeilen von Posteingang und Sammlungen in der Seitenleiste des Arbeitsbereichs immer sichtbar, und die Anzahl der Sitzungen lag darüber. Jetzt steht die Anzahl neben der Schaltfläche, und ein langer Name wird vor ihr abgeschnitten. Auf größeren Bildschirmen ändert sich nichts.",
        },
      },
    },
    "v0.8.1": {
      title: "Sprache und ausformulierte Schritte funktionieren in Pinar Cloud wieder",
      summary:
        "Pinar Cloud transkribiert Sprachkommentare wieder und erzeugt wieder ausformulierte Reproduktionsschritte.",
      changes: {
        "cloud-voice-restored": {
          title: "Sprachtranskription und Ausformulierte Schritte erzeugen sind zurück",
          description:
            "In Version 0.8.0 bot Pinar Cloud wegen eines Serverfehlers weder die Sprachtranskription noch Ausformulierte Schritte erzeugen an. Beides funktioniert wieder, mit denselben Pinar-Cloud-Credits: Sprache verbraucht 1 Credit bis 60 Sekunden und 2 von 61 bis 120 Sekunden, und jede Erzeugung ausformulierter Schritte verbraucht 1. Die lokale App bleibt unverändert.",
        },
      },
    },
    "v0.8.0": {
      title: "Ein Assistent für deine Aufnahmen",
      summary:
        "Ein Chat im Arbeitsbereich beantwortet Fragen zu deiner Arbeit und ordnet sie nach deiner Bestätigung, eine Aufnahmeoption wählt die Sammlung für dich, jede KI-Funktion in Pinar Cloud verbraucht Credits und die Datenschutzerklärung, die Nutzungsbedingungen und die Seite „Service Providers and Subprocessors“ wurden aktualisiert, mit erneuter Zustimmung für Pinar Cloud.",
      changes: {
        "assistant": {
          title: "Frag den Assistenten zu deinen Aufnahmen",
          description: "Ein neuer Chat im Arbeitsbereich, in der lokalen App und in Pinar Cloud, beantwortet Fragen zu deinen Projekten, Sammlungen, Sitzungen, Stapeln und Pins, auch dazu, was auf dem Screenshot eines Pins zu sehen ist. Er erstellt, benennt um, verschiebt, löscht, kommentiert, schließt ab und öffnet wieder, immer als Vorschlag: Nichts ändert sich, bevor du bestätigst, und manche Aktionen lassen sich auf derselben Karte rückgängig machen. In der lokalen App nutzt er die KI, die du in den Einstellungen eingerichtet hast.",
        },
        "automatic-capture-destination": {
          title: "Pinar wählt die Sammlung für neue Aufnahmen",
          description: "Schalte „Sammlung automatisch wählen“ in Einstellungen → Aufnahme ein, und Pinar legt jede neue Aufnahme in einer deiner Sammlungen ab. Im Zweifel landet die Aufnahme im Posteingang, und Aufnahmen aus demselben Stapel bleiben zusammen. So abgelegte Sitzungen zeigen eine Markierung; das Verschieben der Sitzung korrigiert die Wahl und entfernt die Markierung. Die Option braucht verfügbare KI. Solange die Option ohne verfügbare KI eingeschaltet bleibt, landen neue Aufnahmen im Posteingang; um das Ziel selbst zu wählen, schalte sie aus.",
        },
        "assistant-credits": {
          title: "Jede KI-Funktion von Pinar Cloud verbraucht Credits",
          description: "In Pinar Cloud findet jeder KI-Aufruf jetzt innerhalb einer gebuchten Aktion statt. Der Assistent gehört zu Pro und verbraucht 3 KI-Credits pro Nachricht, und eine fehlgeschlagene Antwort gibt sie zurück; einen Vorschlag zu bestätigen oder rückgängig zu machen kostet nichts. Das Erzeugen der ausformulierten Reproduktionsschritte verbraucht jetzt 1 Credit pro Generation; eine fehlgeschlagene Generation erstattet ihn, und ohne Guthaben wird die Anfrage abgewiesen. Bei der automatischen Sammlungswahl verbraucht jede Aufnahme, für die die KI die Sammlung wählt, 1 Credit – auch wenn die Antwort der Posteingang ist; eine fehlgeschlagene oder abgelaufene Wahl erstattet ihn, und ohne Guthaben wird die KI nicht aufgerufen und die Aufnahme landet im Posteingang. Dieselbe Aufnahme erneut hochzuladen kostet nichts. Die Indexierung läuft nicht mehr im Hintergrund: Pins werden nur indexiert, während der Assistent auf eine Nachricht antwortet, was deren 3 Credits schon abdecken; die automatische Wahl nutzt den vorhandenen Index.",
        },
        "legal-update": {
          title: "Aktualisierte Rechtsdokumente",
          description:
            "Die Datenschutzerklärung, die Nutzungsbedingungen und die Seite „Service Providers and Subprocessors“ wurden aktualisiert. Sie beschreiben jetzt die KI-Funktionen von Pinar Cloud, die über das Vercel AI Gateway auf KI-Anbieter zugreifen, dass du für die Daten Dritter in deinen Inhalten der Verantwortliche bleibst, während Pinar als Auftragsverarbeiter handelt, dass der gehostete Dienst auf Servern in Deutschland läuft und die Cookies, die der Dienst verwendet: Pinar verwendet keine Werbe- oder Analyse-Cookies. Wenn du Pinar Cloud nutzt, stimmst du den aktualisierten Dokumenten erneut zu.",
        },
      },
    },
    "v0.7.4": {
      title: "Pinar Cloud zeigt von Anfang an die richtige Schaltfläche",
      summary:
        "Wenn du bei Pinar Cloud angemeldet bist, zeigt die Kopfzeile der Website nicht mehr erst Anmelden und dann App öffnen, und die Karte Fair-Source-Entwicklung unterstützen blitzt bei Pro-Konten nicht mehr auf.",
      changes: {
        "signed-in-header": {
          title: "Kein aufblitzendes Anmelden mehr, wenn du angemeldet bist",
          description:
            "Pinar Cloud erkennt deine Sitzung jetzt schon beim Vorbereiten der Seite. Die Kopfzeile zeigt deshalb von Anfang an App öffnen, und die Karte Fair-Source-Entwicklung unterstützen bleibt bei Pro-Konten ausgeblendet, statt zu erscheinen und wieder zu verschwinden. Kann deine Sitzung kurz nicht geprüft werden, wartet die Kopfzeile, statt Anmelden anzubieten, und prüft kurz danach erneut.",
        },
      },
    },
    "v0.7.3": {
      title: "Updates, die sich über das Menü installieren, und klarere Sprache mit eigener KI",
      summary:
        "Ein Update im Pinar-Menü zu wählen, installiert es jetzt und öffnet Pinar neu. Die lokale App prüft dein Transkriptionsmodell und sagt, warum Sprache fehlschlägt, und die Hilfe deckt viel mehr von Pinar ab.",
      changes: {
        "desktop-updates": {
          title: "Updates installieren sich über das Pinar-Menü",
          description:
            "Der Update-Eintrag im Pinar-Menü installiert jetzt die heruntergeladene Version und öffnet Pinar neu, und der lokale Server startet mit ihr neu. Frühere Versionen schlossen sich, ohne zu aktualisieren; installiere diese Version deshalb einmal über die Download-Seite, danach laufen Updates über das Menü. Kann ein Update nicht starten, bleibt Pinar geöffnet und das Menü meldet es.",
        },
        "local-voice-checks": {
          title: "Sprache mit eigener KI erklärt, was nicht stimmt",
          description:
            "In der lokalen App prüfen Verbindung testen und Speichern unter Einstellungen → KI-Assistent jetzt neben dem Hauptmodell auch das Transkriptionsmodell und sagen, warum die Transkription fehlschlägt, zum Beispiel weil ein API-Schlüssel kein Audio transkribieren darf. Die Einstellungen werden trotzdem gespeichert, wenn nur die Transkription fehlschlägt, und ein Sprachkommentar, der im lokalen Modus fehlschlägt, fordert nicht mehr dazu auf, die Erweiterung mit Pinar Cloud zu verbinden.",
        },
        "help-center": {
          title: "Eine vollständigere Hilfe",
          description:
            "Die Hilfe behandelt jetzt Updates der Desktop-App, Sitzungs-Hooks für Agents, die Verbindung von Agents mit der lokalen App über MCP, API-Schlüssel für Agents, eigene KI in der lokalen App, die Zusammenarbeit an Sammlungen, das Verschieben von Daten zwischen der lokalen App und Pinar Cloud und die Meldungen, wenn sich eine Sitzung nicht abschließen lässt. Mehrere Aussagen, die nicht mehr zu Pinar passten, wurden korrigiert.",
        },
      },
    },
    "v0.7.2": {
      title: "Pinar Cloud auf neuem Hosting",
      summary:
        "Der Cloud-Dienst von Pinar läuft jetzt auf neuem Hosting. Konten, Aufnahmen, Käufe und Guthaben bleiben unverändert, und du musst nichts tun.",
      changes: {
        "cloud-hosting": {
          title: "Neues Hosting für den Cloud-Dienst",
          description:
            "Geteilte Aufnahmen, Sprachtranskription, KI-Vorschläge, Anmelde-E-Mails und Zahlungen laufen jetzt auf neuem Hosting. Während des Umzugs können Aktionen, die Daten speichern, einige Minuten lang nicht verfügbar sein.",
        },
      },
    },
    "v0.7.1": {
      title: "Ein stabileres Pinar-Infobereichssymbol unter Windows",
      summary:
        "Das Windows-Infobereichssymbol startet nach einem erzwungenen Beenden wieder, beendet sich schneller, arbeitet weniger im Hintergrund und ersetzt sich selbst, bevor das Speicherwachstum seiner Laufzeit den Rechner ausbremst.",
      changes: {
        "tray-reliability": {
          title: "Das Symbol startet immer und beendet sich schneller",
          description:
            "Nach dem Beenden über den Task-Manager konnte Pinar den Neustart verweigern, bis eine Sperrdatei von Hand gelöscht wurde; jetzt erkennt es, dass die alte Instanz nicht mehr läuft. Beenden über das Menü wartet nicht mehr auf Hintergrund-Timer, und das Symbol baut sein Menü nicht mehr alle zwei Sekunden neu auf und liest die Einstellung zum Start mit Windows nicht mehr ständig neu ein.",
        },
        "tray-memory-guard": {
          title: "Schutz vor dem Speicherwachstum des Symbols",
          description:
            "Die Desktop-Laufzeit unter dem Symbol reserviert auch im Leerlauf weiter Speicher. Bis das upstream behoben ist, prüft das Symbol alle fünf Minuten seinen eigenen Speicher und ersetzt sich oberhalb von 2 GB unauffällig durch eine neue Instanz. Der lokale Server läuft weiter, Aufnahmen und Agenten werden nicht unterbrochen.",
        },
      },
    },
    "v0.7.0": {
      title: "Lokale KI mit Sprache, ein Weg in die Pinar Cloud und ein klareres Aufnahmeziel",
      summary:
        "Pinar Local nutzt KI wieder über deinen eigenen OpenAI-kompatiblen Endpunkt, jetzt mit Sprachkommentaren. Du kannst deine lokale Arbeit in die Pinar Cloud mitnehmen, in einem einzigen Menü wählen, wo Aufnahmen landen, und sehen, warum ein Anmeldecode nicht angekommen ist.",
      changes: {
        "local-ai-voice": {
          title: "Lokale KI und BYOK mit Sprachkommentaren",
          description:
            "Einstellungen → KI in Pinar Local verbindet einen lokalen Server oder deinen eigenen OpenAI-kompatiblen Anbieter; der Schlüssel liegt im Tresor des Systems. Mit einem Transkriptionsmodell nimmt die Erweiterung im lokalen Modus Sprachkommentare auf, und der lokale Server transkribiert sie und macht daraus auf Wunsch einen Kommentar mit Akzeptanzkriterien. Es werden keine Pinar-Guthaben verbraucht.",
        },
        "local-to-cloud-import": {
          title: "Lokale Arbeit in die Pinar Cloud mitnehmen",
          description:
            "Einstellungen → Daten exportiert Projekte, Sammlungen, Stapel, Sitzungen und Screenshots aus Pinar Local in eine Datei. In der Pinar Cloud importiert derselbe Bereich sie Sitzung für Sitzung, mit Fortschritt und Abbrechen-Schaltfläche. Ein erneuter Import derselben Datei aktualisiert das bereits Importierte, statt es zu duplizieren.",
        },
        "capture-destination-picker": {
          title: "Das Aufnahmeziel in einem einzigen Menü wählen",
          description:
            "Die App und die Optionen der Erweiterung wählen mit einem einzigen Kaskadenmenü, wo neue Aufnahmen landen: zuerst das Projekt, dann die Sammlung, mit Suche, Symbolen und dem gewählten Pfad im Feld. Die Auswahl bleibt zwischen Erweiterung und Server synchron.",
        },
        "sign-in-delivery-errors": {
          title: "Klare Fehler, wenn ein Code nicht gesendet werden kann",
          description:
            "Wenn die Anmelde-E-Mail nicht zugestellt werden kann, sagt Pinar das jetzt in deiner Sprache, statt anzuzeigen, dass ein Code gesendet wurde. Die Antwort ist gleich, ob die Adresse ein Konto hat oder nicht.",
        },
        "windows-desktop": {
          title: "Stabileres Pinar unter Windows",
          description:
            "Die Windows-App startet den lokalen Server über das Infobereichssymbol, berücksichtigt den Start mit Windows, installiert die Sitzungs-Hooks der Agenten und öffnet beim Lesen des KI-Schlüssels kein PowerShell-Fenster mehr.",
        },
      },
    },
    "v0.6.0": {
      title: "MCP-Verwaltung, fokussierte Übergabe und klarerer Pin-Dialog",
      summary:
        "Agenten verwalten jetzt Projekte, Sammlungen, Chargen, Sitzungen, Pins und Kommentare über MCP — lokal ohne Konto, in der Cloud mit Schlüsselberechtigung. Standardmäßig enthält die kompakte Übergabe beim Beenden einer Sitzung nur die Pins, die noch Arbeit brauchen, und der Pin-Dialog im Viewer verzichtet auf die technischen Registerkarten.",
      changes: {
        "mcp-crud": {
          title: "Vollständige MCP-Verwaltung für Sitzungen und Organisation",
          description:
            "Agenten können Projekte, Sammlungen, Chargen, Sitzungen, Pins und Pin-Kommentare über MCP erstellen, lesen, ändern und löschen. Pinar Local bietet diese Operationen Agenten auf demselben Rechner ohne Konto und ohne Schlüssel an; Pinar Cloud wendet bei jeder Operation Berechtigung und Umfang des Schlüssels an.",
        },
        "focused-handoff": {
          title: "Fokussierte Übergabe, vollständiges Detail auf Abruf",
          description:
            "Standardmäßig enthält die kompakte Übergabe beim Beenden einer Sitzung nur die Pins, die noch Arbeit brauchen, mit dem Seitenkontext zum Arbeiten; das vollständige Sitzungsdetail bleibt über die Links der Übergabe erreichbar. Mit Prompt wird der Text kopiert, mit Link nur der Sitzungslink und mit Off wird nichts kopiert. Pin-Notizen und Gesprächskommentare bleiben editierbar, nach den gleichen Regeln wie im Viewer lokal und in der Cloud.",
        },
        "viewer-technical-tabs-removed": {
          title: "Klarerer Pin-Dialog ohne technische Registerkarten",
          description:
            "Der Pin-Dialog im Viewer bietet die technischen Registerkarten nicht mehr an. Der Pin-Kontext wird jetzt direkt in der Vorschau angezeigt, und die Gesprächsregisterkarte öffnet zuerst und hält Kommentare, Belege und Änderungen zusammen.",
        },
      },
    },
    "v0.5.1": {
      title: "Cloud-Zugriff für Agenten und klarere Pin-Prüfungen",
      summary:
        "Pro-Konten können Agenten bereichsgebundene Cloud-Schlüssel bereitstellen und manuell konfigurierte MCP-Operationen nutzen. Der Viewer bündelt Pin-Unterhaltungen und Prüfaktionen und bietet klarere Freigabesteuerung.",
      changes: {
        "cloud-agent-access": {
          title: "Bereichsgebundene Schlüssel für Agenten",
          description:
            "Konten von Pinar Cloud Pro können persönliche Agentenschlüssel mit Ressourcenbereich, Berechtigung und Ablaufdatum erstellen, deren Status und letzte Verwendung einsehen und sie widerrufen. Schlüssel, deren Berechtigung Lesezugriff umfasst, können private Markdown-Inhalte und Bilder innerhalb ihres Bereichs lesen. Pinar Local stellt diese Schlüssel nicht aus.",
        },
        "agent-mcp-operations": {
          title: "Pinar-Cloud-Operationen über MCP",
          description:
            "Ein kompatibler MCP-Client kann Cloud-Operationen nutzen, nachdem du seinen HTTP-Endpunkt und einen Authorization: Bearer-Header mit einem Agentenschlüssel manuell konfiguriert hast. Die verfügbaren Tools lesen Daten zu Projekten, Sammlungen, Sitzungen und Stapeln im erlaubten Bereich, organisieren Ressourcen und veröffentlichen oder widerrufen Freigabelinks ausdrücklich, wenn der Schlüssel die nötige kontoweite Berechtigung besitzt. OAuth, automatische Erkennung, Löschen und Abrechnungsfunktionen sind nicht enthalten.",
        },
        "viewer-sharing-followups": {
          title: "Pin-Unterhaltungen und klarere Freigabesteuerung",
          description:
            "Der Viewer führt ursprüngliche Pin-Notizen, spätere Kommentare und Agentenergebnisse in der Unterhaltung jedes Pins zusammen. Berechtigte Personen können kommentieren sowie eine Prüfung abschließen oder wieder öffnen. Vorschaubilder von Aufnahmen lassen sich in einer zoombaren Ansicht öffnen; Pin-Bezeichnungen sind klarer und ein Datenschutzhinweis erscheint, wenn Teile einer Aufnahme nicht geprüft wurden. Freigabelinks lassen sich veröffentlichen, kopieren und widerrufen. Beim gebündelten Widerruf werden nur direkte Sitzungslinks erfasst, nicht geerbte Links eines Projekts, einer Sammlung oder eines Stapels.",
        },
      },
    },
    "v0.5.0": {
      title: "Sammlungsprüfer und eine ruhigere Arbeitsfläche",
      summary: "Ein Pro-Konto kann Prüfer zu einer Sammlung einladen. Gehostetes Cloud folgt dem aktuellen Angebot jedes Kontos. Die Ansicht bereitet Prompt kopieren beim Öffnen einer Sitzung vor, und die Arbeitsliste aktualisiert sich mit weniger Hintergrundladen.",
      changes: {
        "cloud-offer-eligibility": {
          title: "Die Cloud-Berechtigung folgt dem aktuellen Angebot",
          description: "Die lokale App und ein selbst gehosteter Server bleiben kostenlos. Gehostetes Pinar Cloud folgt dem aktuellen Angebot und der Berechtigung dieses Kontos: Ein neues Konto kann eine zeitlich begrenzte Bewertung erhalten, und ein früheres Konto kann die Berechtigung behalten, die es schon hat. Es gibt keine einheitliche Frist für alle Konten. Wenn die Seite mit den Tarifen eine Bewertung anbietet, sind es 14 Tage Pinar Cloud, bis zu 250 MB, ohne Kreditkarte. Die Sprachtranskription bleibt ein Pro-Vorteil. Während einer Bewertung verlangen Speicher- und KI-Guthaben-Zusätze Pro.",
        },
        "collection-reviewers": {
          title: "Prüfer zu einer Sammlung einladen",
          description: "Ein Pro-Konto kann jemanden per E-Mail einladen, eine einzelne Sammlung anzusehen und zu prüfen. Der Gast meldet sich an und nimmt die Einladung in der App an. Der Eigentümer kann den Zugriff widerrufen. Endet das Pro des Eigentümers, bleibt die Sammlung in der Liste, aber die Prüfung pausiert, bis Pro wieder aktiv ist. Die Einladung gilt nicht für andere Sammlungen.",
        },
        "viewer-prompt-ready": {
          title: "Prompt kopieren ist bereit, wenn die Ansicht öffnet",
          description: "Das Öffnen einer gruppierten Sitzung bereitet Prompt kopieren im Hintergrund vor. Die Schaltfläche zeigt Prompt wird vorbereitet… während des Ladens und Prompt konnte nicht vorbereitet werden, wenn es fehlschlägt. Prompt kopieren bleibt die Hauptaktion. Prompt öffnen *.md bleibt im Sitzungsmenü.",
        },
        "quieter-workspace-refresh": {
          title: "Die Arbeitsliste aktualisiert sich seltener",
          description: "Die Sitzungsliste sucht etwa alle 30 Sekunden nach Änderungen von außen, statt alle paar Sekunden. Zurück zum Tab, oder Erstellen, Verschieben, Löschen oder Teilen, aktualisiert Stapel und Freigabelinks sofort. Bereits geteilte Sitzungen bleiben zwischen diesen Aktualisierungen markiert.",
        },
      },
    },
    "v0.4.7": {
      title: "Cloud-Anmeldung in den Erweiterungseinstellungen",
      summary: "Die Erweiterung meldet sich mit einem E-Mail-Code eines bereits auf der Website erstellten Kontos bei Pinar Cloud an. Die Einstellungen sind jetzt in Einstellungen und Erfassung gegliedert.",
      changes: {
        "extension-cloud-account-settings": {
          title: "E-Mail-Anmeldung und übersichtlichere Einstellungen",
          description: "Erstellen Sie zuerst ein Konto auf pinar.dev und fordern Sie dann in den Einstellungen für den Remote-Server der Erweiterung einen E-Mail-Code an. Die Zustimmung zu den Nutzungsbedingungen erfolgt auf der Website. Einstellungen bündelt Speicherort, Sprache und Design; Erfassung bündelt die Übergabe an den Agenten und den Datenschutz.",
        },
      },
    },
    "v0.4.6": {
      title: "Klarere E-Mail-Anmeldung und Pro-Zugang",
      summary: "Die E-Mail-Bestätigung zeigt einen einfacheren Rechtshinweis. Konten mit gewährtem Pro erhalten die regulären Tariflimits.",
      changes: {
        "sign-in-and-complimentary-pro": {
          title: "E-Mail-Bestätigung und Pro-Leistungen",
          description: "Die Anmeldung zeigt keine Versionsnummer der Rechtstexte mehr und stellt die Aktion zum E-Mail-Wechsel mit Umrandung dar. Kostenlose Pro-Konten erhalten den regulären Pro-Speicher und die üblichen KI-Guthaben.",
        },
      },
    },
    "v0.4.5": {
      title: "Übersichtlicher Fußbereich und Kontomenü",
      summary: "Der Fußbereich der Startseite folgt direkt auf den Inhalt. Das Kontomenü zeigt Plan- und Abrechnungsaktionen nur, wenn sie verfügbar sind.",
      changes: {
        "landing-footer-and-account-menu": {
          title: "Weniger Leerraum auf der Startseite",
          description: "Unterstützungskarte und Fußbereich stehen direkt nach dem Inhalt. Kostenlose Konten ohne Stripe-Kunden können die Pläne öffnen; Konten ohne Abrechnung sehen keinen nicht verfügbaren Abrechnungslink mehr.",
        },
      },
    },
    "v0.4.4": {
      title: "E-Mail-Konten und Jahresabo",
      summary: "Pinar Cloud Free beginnt jetzt mit der Anmeldung per E-Mail. Pro hat einen einzigen Jahrespreis mit klareren Angaben zu Aufbewahrung, Speicher und Zusatzpaketen.",
      changes: {
        "email-first-cloud": {
          title: "Cloud-Anmeldung per E-Mail",
          description: "Erstellen Sie ein Free-Konto oder melden Sie sich mit einem sechsstelligen Code aus einer E-Mail an. Temporäre E-Mail-Domains werden gesperrt, eigene Domains akzeptiert und die Erweiterung erzeugt keine temporären Anmeldecodes mehr.",
        },
        "annual-only-pricing": {
          title: "Ein einziges Pro-Jahresabo",
          description: "Neue Pro-Abos kosten in Brasilien R$ 99 pro Jahr und andernorts US$ 29 pro Jahr. Bestehende Abos behalten ihren Preis. Free-Daten bleiben in der Cloud 30 Tage erhalten; Pro enthält 2 GB und anfangs 500 KI-Credits. Monats- und Founder-Angebote entfallen, und die Rechtshinweise der Preisseite stehen im Footer.",
        },
      },
    },
    "v0.4.3": {
      title: "Version ohne Ortskennzeichnung",
      summary: "Die Einstellungen zeigen nur die Versionsnummer. Die Adresse sagt bereits, ob du in der Cloud oder auf diesem Computer bist.",
      changes: {
        "version-without-runtime-badge": {
          title: "Die Cloud-Kennzeichnung neben der Version entfällt",
          description: "Über wiederholt Cloud oder Lokal nicht mehr neben der Version. Die Adresse der Website zeigt bereits, welche von beiden genutzt wird.",
        },
      },
    },
    "v0.4.2": {
      title: "Die Erweiterung bleibt angemeldet",
      summary:
        "Die Erweiterung zeigt kein Unauthorized mehr, wenn der Browser auch eine Sitzung der Pinar-Website hat.",
      changes: {
        "extension-session-isolation": {
          title: "Die Anmeldung der Erweiterung steht für sich",
          description:
            "Der Remote-Speicher nutzt die eigene Anmeldung der Erweiterung. Die Website-Sitzung gilt nur, wenn die Erweiterung keine eigene gesendet hat, sodass eine ältere Website-Anmeldung die Erweiterung nicht blockiert.",
        },
      },
    },
    "v0.4.1": {
      title: "Nachhaltige KI-Guthaben und passender Speicher",
      summary:
        "Pro startet jetzt einmalig mit 500 Pinar-Cloud-KI-Guthaben und 2 GB Cloud-Speicher. Zusatzpakete sind kleiner und klarer und bleiben 12 Monate gültig, ohne monatliche Erneuerung der Guthaben.",
      changes: {
        "sustainable-ai-credits": {
          title: "500 anfängliche Pinar-Cloud-KI-Guthaben",
          description:
            "Das erste Pro-Abonnement gewährt einmalig 500 Pinar-Cloud-KI-Guthaben. Sprachtranskription kostet bis 60 Sekunden ein Guthaben und von 61 bis 120 Sekunden zwei; weitere Guthaben gibt es in Paketen zu 500 mit 12 Monaten Gültigkeit.",
        },
        "right-sized-storage": {
          title: "2 GB in Pro mit 1-GB- und 5-GB-Paketen",
          description:
            "Pro umfasst 2 GB Cloud-Speicher. Kaufbare Pakete enthalten nun 1 GB oder 5 GB, sind stapelbar und 12 Monate gültig; zuvor gekaufte 5-GB- und 20-GB-Zuteilungen bleiben erhalten.",
        },
        "storage-expiry-protection": {
          title: "Ein klarer Ablauf nach Speicherablauf",
          description:
            "Übersteigt die Nutzung das verbleibende Kontingent, werden neue Uploads beim Ablauf pausiert. Der Überschuss erhält 30 Tage Schonfrist und bleibt bis Tag 90 wiederherstellbar, bevor er für einen separat geprüften Bereinigungsprozess infrage kommt.",
        },
      },
    },
    "v0.4.0": {
      title: "Kontinuierliche Erfassung, gemeinsame Prüfung und KI an jedem Pin",
      summary:
        "Eine Erfassungssitzung begleitet Sie jetzt über mehrere Seiten und speichert jeden Screenshot und Pin als einen Eintrag. Die Prüfung ist im Viewer vereint, das Founder-Angebot wurde eingestellt und Pins erhalten Struktur, technische Belege und KI-Aktionen.",
      changes: {
        "continuous-capture-session": {
          title: "Eine fortlaufende Sitzung über mehrere Seiten",
          description:
            "Pinnen Sie auf einer Seite, navigieren Sie weiter und schließen Sie nur einmal ab. Pinar erfasst jeden Pin vor der Navigation, behält die Nummerierung seitenübergreifend bei und speichert den gesamten Ablauf als eine Sitzung ohne Batch-Slots.",
        },
        "unified-session-review": {
          title: "Alle Bildschirme und Pins gemeinsam prüfen",
          description:
            "Mehrseitige Sitzungen öffnen sich in einem Pan-und-Zoom-Viewer mit allen Anmerkungen im Seitenbereich. Tab prüft die aktive Erfassung, Esc blendet die Toolbar aus und gespeicherte Sitzungen bleiben im Viewer.",
        },
        "founder-retired": {
          title: "Founder-Angebot eingestellt",
          description:
            "Neue Käufe bieten nur noch Free und Pro. Da keine Founder-Abonnements bestehen, entfernt die Migration das Angebot und stoppt zur ausdrücklichen Behandlung, falls sie unerwartete Founder-Konten, Käufe, Zuweisungen, Captures oder aktive Reservierungen findet.",
        },
        "element-structure": {
          title: "Struktur an jedem Element-Pin",
          description:
            "Jeder Element-Pin speichert seinen HTML-Baum, berechnete Stile abseits der Standardwerte, Schriften, Symbole und umgebende Elemente. Der Viewer zeigt sie unter Struktur, und sie reisen im pinar-visual-context-Block mit.",
        },
        "technical-evidence": {
          title: "Technische Belege",
          description:
            "Konsolenfehler, fehlgeschlagene Anfragen und die während des Pinnens beobachtete Umgebung werden beim Pin aufgelistet, eingestuft als Nach Interaktion oder Gleiche Seite. Nichts wird abgeleitet und kein Pinar-Cloud-Credit verbraucht.",
        },
        "pin-diagnosis": {
          title: "Einen Pin in Pinar Cloud diagnostizieren (3 Credits)",
          description:
            "Die KI erklärt die wahrscheinliche Ursache des Pins anhand seiner Struktur und schlägt eine CSS-Korrektur mit Konfidenzstufe vor. Akzeptieren, bearbeiten oder verwerfen Sie sie; nur akzeptierte Diagnosen bleiben beim Pin.",
        },
        "save-as-component": {
          title: "Einen Pin in Pinar Cloud als Komponente speichern (10 Credits)",
          description:
            "Verwandeln Sie ein erfasstes Element in HTML + CSS, React + Tailwind oder Preact + htm, mit Dateien, Abhängigkeiten, Hinweisen zur Genauigkeit, Vorschau, ZIP-Download und StackBlitz.",
        },
        "step-recording": {
          title: "Reproduktionsschritte aufzeichnen und ordnen",
          description:
            "Drücken Sie G auf der Seite, um Klicks, Tippen, Scrollen und Navigation aufzuzeichnen. Öffnen Sie Pinar erneut, pinnen und kopieren Sie, um die Zeitleiste anzuhängen; ein erneutes G verwirft sie. Der Viewer macht daraus knappe, ausformulierte Schritte für Ihren lokalen Agenten.",
        },
        "collection-design-system": {
          title: "Design-System einer Collection in Pinar Cloud (15 Credits)",
          description:
            "Extrahieren Sie die gemeinsamen Farben, Typografie, Abstände, Radien und Schatten aus den Pins einer Collection. Exportieren Sie als CSS-Variablen, Tailwind-Theme, W3C-Tokens oder DESIGN.md.",
        },
        "windows-tray-icon": {
          title: "Scharfes Windows-Tray-Symbol",
          description:
            "Das Symbol im Infobereich wird in der Größe gerendert, die die Display-Skalierung anfordert, und ist bei 125 %, 150 % oder 200 % nicht mehr unscharf.",
        },
      },
    },
    "v0.3.6": {
      title: "Update-Prüfung in der Menüleiste ist sichtbar",
      summary:
        "Die Menüleisten-App zeigt Suche nach Updates, Aktuell oder Update-Prüfung fehlgeschlagen, jeweils mit einem 10-Sekunden-Countdown zurück zu Nach Updates suchen.",
      changes: {
        "tray-update-status": {
          title: "Update-Status im Tray",
          description:
            "Nach Updates suchen zeigt Suche nach Updates, während die Prüfung läuft. Wenn Sie aktuell sind, steht Aktuell (10s). Bei einem Fehler steht Update-Prüfung fehlgeschlagen (10s). Beides zählt herunter und kehrt zu Nach Updates suchen zurück. Ein Klick während des Countdowns prüft erneut.",
        },
      },
    },
    "v0.3.5": {
      title: "Konto-Tab, einmaliger Plan nur Founder, schnellere Capture-Kopie",
      summary:
        "Der Konto-Tab der Erweiterung ist eine einzeilige Codeleiste. Der Einmalplan ist nur Founder. Die Capture kopiert Kommentare, sobald sie bereit sind, und Alt+Enter wirkt wie Ctrl+Enter.",
      changes: {
        "account-tab-options": {
          title: "Codeleiste im Konto-Tab",
          description:
            "Free-Installationen erzeugen einen temporären Code in einer Icon-Zeile, mit Countdown unter dem Feld. Bezahlte Konten zeigen E-Mail und Plan; Abmelden ist Outline; Abonnement verwalten nur bei Pro.",
        },
        "lifetime-folded-into-founder": {
          title: "Lifetime ist Founder",
          description:
            "Der einmalige Plan ist nur Pinar Founder. Der Checkout akzeptiert weiterhin das alte lifetime_founder-Metadatum. Es gibt kein Lifetime-Label, keine Env und keinen Stripe-Price-Alias.",
        },
        "capture-copy-sooner": {
          title: "Kopieren, bevor der Screenshot gespeichert ist",
          description:
            "Ctrl+Enter, Command+Enter oder Alt+Enter kopiert zuerst Kommentare und Locator, während der Helfer den Screenshot noch speichert. Der Fortschritt bleibt nicht mehr bei 80 %, wenn das Einfügen schon bereit ist.",
        },
      },
    },
    "v0.3.4": {
      title: "Richtlinien gelten mit dem Fortfahren",
      summary:
        "Zahlen auf Plans oder das Bestätigen eines Konto-Codes akzeptiert die aktuellen Nutzungsbedingungen, die Datenschutzerklärung und die zulässige Nutzung. Es gibt keinen Extra-Dialog.",
      changes: {
        "checkout-policy-acceptance": {
          title: "Zahlen bedeutet zustimmen",
          description:
            "Ein bezahlter Checkout auf Plans speichert die aktuellen Nutzungsbedingungen, die Datenschutzerklärung und die zulässige Nutzung. Der Extra-Dialog entfällt.",
        },
        "sign-in-policy-acceptance": {
          title: "Anmelden bedeutet zustimmen",
          description:
            "Die Bestätigung des Konto-E-Mail-Codes speichert dieselben aktuellen Richtlinien. Der Extra-Annahme-Schritt entfällt. Remote-Free akzeptiert weiterhin in den Erweiterungsoptionen.",
        },
      },
    },
    "v0.3.3": {
      title: "Lokales Kontomenü und Free ohne KI",
      summary:
        "Der lokale Workspace nutzt dasselbe Konto-Popover wie Free. Die Startseite liegt in diesem Menü, und Free enthält keine KI-Guthaben und keine Zusammenfassungen mehr.",
      changes: {
        "local-account-menu": {
          title: "Lokales Kontomenü",
          description:
            "Die Fußzeile des lokalen Workspace öffnet jetzt dasselbe Konto-Popover wie Free. Die Startseite liegt im Menü. Abmelden entfällt lokal, weil es keine Cloud-Sitzung zum Beenden gibt.",
        },
        "free-without-ai": {
          title: "Free ohne KI",
          description:
            "Free vergibt keine KI-Guthaben mehr und zeigt keine KI-Zusammenfassung. Zusammenfassungen bleiben bei Pro, Founder und Lifetime. Pläne und Hilfe spiegeln diese Grenze.",
        },
      },
    },
    "v0.3.2": {
      title: "Vollständiger Windows-Installer",
      summary:
        "Der Windows-Download ist jetzt das vollständige Setup-ZIP. Entpacken und Pinar-Setup.exe neben dem Ordner .installer ausführen.",
      changes: {
        "windows-setup-zip": {
          title: "Vollständiges Windows-Setup-ZIP",
          description:
            "GitHub Releases veröffentlicht jetzt win-x64-Pinar-Setup.zip mit Pinar-Setup.exe und dem .installer-Payload. Die 1,2-MB-Stub-EXE wird nicht mehr gelistet, weil sie allein nicht installiert.",
        },
        "windows-help-links": {
          title: "Windows-Installationslinks",
          description:
            "Hilfe und Optionen laden das ZIP. Nach dem Entpacken den Ordner .installer neben Pinar-Setup.exe belassen und SmartScreen mit Weitere Informationen und Trotzdem ausführen umgehen, falls Windows ihn zeigt.",
        },
      },
    },
    "v0.3.1": {
      title: "Windows-App und eigene Hilfe-Titelbilder",
      summary:
        "Starte Pinar über den Infobereich unter Windows, lade den Setup-Installer herunter und öffne Hilfeartikel mit jeweils eigenem Titelbild.",
      changes: {
        "windows-desktop-app": {
          title: "Windows-Desktop-App",
          description:
            "Pinar liefert jetzt eine Infobereich-App für Windows. Laden Sie win-x64-Pinar-Setup.exe herunter, führen Sie den Installer aus und starten Sie den lokalen Helfer über den Infobereich — denselben lokalen Aufnahmeablauf wie unter macOS.",
        },
        "unique-help-covers": {
          title: "Eigene Hilfe-Titelbilder",
          description:
            "Jeder der 27 Hilfeartikel hat jetzt ein eigenes Titelbild, sodass Installations-, Erste-Aufnahme-, Tastaturkürzel- und Abrechnungsanleitungen nicht mehr dasselbe Screenshot teilen.",
        },
        "windows-first-run-help": {
          title: "Hilfe beim ersten Start unter Windows",
          description:
            "Die Installationsanleitung erklärt jetzt, wie Sie den SmartScreen-Hinweis beim ersten Start umgehen: „Weitere Informationen“ öffnen und „Trotzdem ausführen“ wählen.",
        },
      },
    },
    "v0.3.0": {
      title: "Übersichtlicher Arbeitsbereich und Aufnahmeablauf",
      summary: "Organisiere wachsende Sammlungen, passe Pinar zentral an und prüfe jede Aufnahme mit klarerem visuellem Feedback und besserer Hilfe.",
      changes: {
        "workspace-organization": { title: "Organisation des Arbeitsbereichs", description: "Verschachtelte Sammlungen unterstützen größere Bibliotheken mit klarerer Hierarchie, anpassbarer Navigation, kompakten Bedienelementen und Sammlungskontext in der Gesamtansicht." },
        "global-settings": { title: "Globale Einstellungen", description: "Ein eigener Bereich bündelt allgemeine Einstellungen sowie Aufnahme, Datenschutz, Oberfläche, Design und Kopierdetails in einer einheitlichen Bedienung." },
        "capture-feedback": { title: "Klareres Aufnahmefeedback", description: "Auswahlmaße, fokussierte Pin-Kommentare, Bildvorschauen, ausgeblendete Bereiche und Speicherfortschritt machen den Aufnahmeablauf flüssiger und vorhersehbarer." },
        "help-center": { title: "Verbesserte Hilfe", description: "Installations- und Erste-Schritte-Anleitungen sind kürzer und klarer, Bilder öffnen sich mit Zoom und lange Artikel markieren den sichtbaren Abschnitt." },
      },
    },
    "v0.2.0": {
      title: "Aufnahme-Stapel und synchronisierte Einstellungen",
      summary:
        "Fasse Aufnahmen mehrerer Seiten zu einem Prompt zusammen, halte alle Einstellungen auf dem Server und nutze Pinar durchgehend in sieben Sprachen.",
      changes: {
        "capture-batches": {
          title: "Aufnahme-Stapel",
          description:
            "Alt+Umschalt+B fasst die nächsten Aufnahmen zusammen; erneut drücken schließt ab und kopiert sie als einen Prompt. Stapel liegen in einem Ordner der Seitenleiste; Alt+Umschalt+X oder das Symbolmenü schließt einen ohne Kopieren.",
        },
        "server-preferences": {
          title: "Einstellungen auf dem Server",
          description:
            "Aufnahmeziel, Stapelkopie, Handoff-Form, verborgene URL-Schlüssel und Sprache liegen auf dem Server und bleiben mit der Erweiterung synchron. Die Einstellungen erhalten Abschnitte für Aufnahme, Handoff und Datenschutz.",
        },
        "localized-everywhere": {
          title: "Sieben Sprachen überall",
          description:
            "Toolbar, Symbolmenü und der an den Agenten übergebene Prompt folgen der gewählten Sprache, zusammen mit Arbeitsbereich und Optionen.",
        },
        "progress-toolbar": {
          title: "Fortschritt in der Toolbar",
          description:
            "Cmd+Enter macht die Toolbar zur Fortschrittsanzeige - speichern, fertig oder Fehler - und der Screenshot-Verschluss dauert nur noch zwei Frames. Das Abschließen eines Stapels meldet sein Ergebnis als Benachrichtigung.",
        },
        "about-and-versioning": {
          title: "Über und eine Version",
          description:
            "Einstellungen > Über zeigt, was Pinar ist, seine Version und die Versionshinweise. Eine Produktversion bestimmt App, Website und Tags; Produktions-Builds entstehen nur aus einem Release-Tag.",
        },
      },
    },
    "v0.1.5": {
      title: "Zuverlässiger Start bei der Anmeldung",
      summary:
        "Pinar.app bewahrt die bestehende macOS-Login-Konfiguration, ohne den Agenten unnötig neu zu laden.",
      changes: {
        "idempotent-login-setup": {
          title: "Idempotente Login-Einrichtung",
          description:
            "Die Tray-App prüft, ob der LaunchAgent bereits existiert, bevor sie ihn konfiguriert, und vermeidet so einen zweiten Start durch RunAtLoad.",
        },
        "preference-preserved": {
          title: "Einstellung bleibt erhalten",
          description:
            "Die gespeicherte Einstellung Start at Login bleibt unverändert, ohne Unload-/Reload-Zyklen beim normalen Start.",
        },
      },
    },
    "v0.1.4": {
      title: "Serialisierter macOS-Tray-Start",
      summary:
        "Gleichzeitig laufende Agent-Hooks können keine doppelten Pinar.app-Instanzen oder Geister-Kacheln im Dock mehr erzeugen.",
      changes: {
        "single-app-instance": {
          title: "Eine App-Instanz",
          description:
            "Eine atomare PID-Sperre lässt die laufende Tray-App die Kontrolle behalten, während ein doppelter Start sauber beendet wird.",
        },
        "coordinated-hooks": {
          title: "Koordinierte Hooks",
          description:
            "Sitzungs-Hooks und der Installer serialisieren jetzt den Tray-Start und warten auf Bereitschaft, statt sich gegenseitig zu überholen.",
        },
      },
    },
    "v0.1.3": {
      title: "Präzisere Konto- und iframe-Aufnahmeabläufe",
      summary:
        "Kontoverwaltung, iframe-Zielauswahl, Upload-Deduplizierung, öffentliche Navigation und Schutz vor doppeltem Tray-Start wurden gemeinsam verfeinert.",
      changes: {
        "nested-iframe-locators": {
          title: "Locator in verschachtelten iframes",
          description:
            "Erfasste DOM-Pfade bewahren jetzt jede Frame-Grenze, sodass Pins in verschachtelten iframes genauer gefunden werden.",
        },
        "single-flight-uploads": {
          title: "Single-Flight-Uploads",
          description:
            "Wiederholte Aufnahme-Anfragen teilen sich einen laufenden Upload und verhindern so doppelte Sitzungen und Upload-Wettläufe.",
        },
        "account-clarity": {
          title: "Klarere Kontoansicht",
          description:
            "Der Kontobildschirm der Erweiterung macht Plan, Speicher, Abrechnung und den Status der rechtlichen Zustimmung leichter verständlich und steuerbar.",
        },
        "duplicate-launch-guard": {
          title: "Schutz vor doppeltem Start",
          description:
            "Agent-Sitzungs-Hooks erkennen eine bereits laufende macOS-Tray-App, bevor sie eine weitere Instanz öffnen.",
        },
      },
    },
    "v0.1.2": {
      title: "Pinar.app für macOS",
      summary:
        "Die lokale Pinar-Erfahrung liegt jetzt in einer nativen Menüleisten-App mit eingebettetem Helper, Login-Steuerung und Updates über GitHub.",
      changes: {
        "native-menu-bar-app": {
          title: "Native Menüleisten-App",
          description:
            "Öffnen Sie den Workspace, starten oder stoppen Sie den lokalen Server, prüfen Sie den aktiven Port und steuern Sie Start at Login direkt aus Pinar.app.",
        },
        "bundled-local-helper": {
          title: "Mitgelieferter lokaler Helper",
          description:
            "Die App legt das lokale Pinar-Verzeichnis an, startet den Helper und registriert unterstützte KI-Agent-Hooks, ohne einen separaten Daemon zu installieren.",
        },
        "automatic-updates": {
          title: "Automatische Updates",
          description:
            "Die App prüft signierte Artefakte aus GitHub Releases und lehnt versehentliche Downgrades ab.",
        },
        "unified-macos-installer": {
          title: "Einheitlicher macOS-Installer",
          description:
            "Der öffentliche Installer lädt Pinar.app jetzt herunter, installiert und startet sie als unterstütztes lokales Produkt unter macOS.",
        },
      },
    },
    "v0.1.1": {
      title: "Visuelle Aufnahme, Cloud-Workspace und Founder",
      summary:
        "Die erste getaggte Produktversion verband Browser-Annotationen mit lokalen und Cloud-Workspaces, KI-Agent-Handoffs, Teilen, Plänen und Datenschutzsteuerungen.",
      changes: {
        "element-and-area-capture": {
          title: "Element- und Bereichsaufnahme",
          description:
            "Pinnen Sie ein oder mehrere DOM-Elemente oder freie Bereiche, schreiben Sie Kommentare, erfassen Sie Screenshots und kopieren Sie ein strukturiertes Paket aus Chrome.",
        },
        "local-helper-and-agent-hooks": {
          title: "Lokaler Helper und Agent-Hooks",
          description:
            "Ein Loopback-Helper speichert Screenshots und Verlauf, während installierte Sitzungs-Hooks unterstützte Coding-Agenten bereithalten, Pinar-Kontext zu empfangen.",
        },
        "cloud-workspace-and-sharing": {
          title: "Cloud-Workspace und Teilen",
          description:
            "Passwortlose Konten, Projekte, verschachtelte Sammlungen, Aufnahme-Viewer sowie nicht gelistete Links für Sitzung, Projekt und Sammlung kamen gemeinsam.",
        },
        "plans-ai-and-storage": {
          title: "Pläne, KI und Speicher",
          description:
            "Free, Pro und begrenzter Founder-Zugang führten Cloud-Aufbewahrung, Speicherkontingente, KI-Zusammenfassungen, Abonnements und optionale Credit- oder Speicherpakete ein.",
        },
        "privacy-and-legal-controls": {
          title: "Datenschutz und rechtliche Steuerungen",
          description:
            "Schwärzung sensibler Felder, manuelle Masken, versionierte Zustimmung und veröffentlichte Dienstrichtlinien zogen die Sicherheitsgrenze der Cloud.",
        },
      },
    },
  },
} satisfies ReleaseLocale;

export default locale;

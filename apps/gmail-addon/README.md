# Konglo Aufgaben – Gmail-Add-on

Seitenleiste in Gmail (Browser und App), mit der man eine Mail als Aufgabe in
konglodigital festhält. Plan und Hintergründe: [`docs/gmail-aufgaben-addon.md`](../../docs/gmail-aufgaben-addon.md).

Das Formular enthält Bereich, Projekt, Fälligkeit, Priorität, Zuständige und eine
Notiz. Als Titel dient der Betreff. Ist die Mail schon erfasst, zeigt die Leiste
das oben unter „Schon erfasst“. Dort lässt sich die Aufgabe auch abhaken.

## Berechtigungen

Das Add-on fragt nur nach dem Nötigsten:

- die **geöffnete** Mail lesen, solange das Add-on benutzt wird (nicht das ganze Postfach)
- Verbindung zu einem externen Dienst (konglodigital)
- die eigene Mailadresse (wer geklickt hat)

Es setzt keine Labels und ändert nichts im Postfach.

## Voraussetzungen

- Auf dem Server ist `TASKS_INBOUND_SECRET` gesetzt (mindestens 32 Zeichen, siehe `.env.example`).
- Die Migration `supabase/migrations/20261216120000_tasks_email_assignees.sql` ist eingespielt.
- Wer das Add-on nutzt, hat in konglodigital ein Konto **mit derselben Mailadresse
  wie in Gmail** und Zugang zur Verwaltung. Sonst meldet das Add-on, dass die
  Adresse nicht bekannt ist. (Abweichende Adressen sind vorerst zurückgestellt.)

## Einrichten (einmalig)

1. Unter [script.google.com](https://script.google.com) ein neues Projekt
   „Konglo Aufgaben“ anlegen, am besten mit dem Vereins-Account, damit es nicht
   an einer Person hängt.
2. **Projekteinstellungen** → „Manifestdatei appsscript.json im Editor anzeigen“ aktivieren.
3. Inhalt von `appsscript.json` und `Code.gs` aus diesem Ordner in den Editor
   kopieren und speichern. Alternativ mit [clasp](https://github.com/google/clasp):
   `.clasp.json.example` nach `.clasp.json` kopieren, Script-ID eintragen, `npx @google/clasp push`.
4. **Projekteinstellungen → Script-Properties** anlegen:
   - `KONGLO_BASE_URL`: die Adresse von konglodigital, ohne `/` am Ende
   - `KONGLO_SECRET`: derselbe Wert wie `TASKS_INBOUND_SECRET` auf dem Server

## Installieren

**Für sich selbst:** Bereitstellen → Bereitstellungen testen → Installieren.

**Für den Vorstand:** Das Projekt mit den anderen teilen (Leserechte reichen).
Sie öffnen es und installieren es ebenfalls über „Bereitstellungen testen“.
Danach Gmail neu laden. Rechts erscheint ein Symbol mit Haken.

Beim ersten Öffnen fragt Google nach den Berechtigungen und warnt „Google hat
diese App nicht überprüft“. Mit **Erweitert → Weiter zu Konglo Aufgaben**
bestätigen. Für einen kleinen Kreis ist keine Prüfung durch Google nötig.

## Ändern

Code hier im Repo ändern und in das Apps-Script-Projekt übernehmen (kopieren
oder `clasp push`). Bei Testbereitstellungen reicht dann Speichern und Gmail
neu laden.

## Schnittstelle

Alle Aufrufe schicken `Authorization: Bearer <KONGLO_SECRET>` und `actorEmail`.

| Methode | Pfad | Zweck |
| --- | --- | --- |
| GET | `/api/tasks/inbound/options` | Listen samt Projekten und Personen zum Zuweisen |
| GET | `/api/tasks/inbound/status?messageId=` | Aufgaben zu dieser Mail |
| POST | `/api/tasks/inbound` | Aufgabe anlegen; dieselbe Mail landet nicht doppelt im selben Projekt |
| POST | `/api/tasks/inbound/done` | Aufgabe abhaken |

# Gmail-Add-on und Aufgabenbereich

Stand: umgesetzt im Branch `feature/gmail-aufgaben`.

## Ziel

Mails an vorstand@… kommen per Weiterleitung in die persönlichen Postfächer.
Wer eine davon als Aufgabe festhalten will, klickt in der Gmail-Seitenleiste
auf „Als Aufgabe anlegen“. Die Aufgabe landet in konglodigital, mit Absender,
Betreff, Auszug und Link zurück zur Mail. Geantwortet wird weiter aus dem
eigenen Postfach. Nur Mails, die jemand bewusst markiert, werden zu Aufgaben.

## Entscheidungen

| Thema | Entscheidung |
| --- | --- |
| Ort im Tool | Neuer Menüpunkt **Aufgaben** ganz oben in der Verwaltung, mit Reitern **Persönlich · Vorstand · Buchhaltung**, je nach Rechten |
| Persönliche Listen | Für jede Person mit Verwaltungszugang (mindestens ein Ressort offen). Nur sie selbst sieht ihre Liste, auch Admins nicht, auch nicht in der Rechte-Vorschau |
| Zuweisen | Beliebig viele Personen pro Aufgabe, nur Personen mit Verwaltungszugang. Hakt eine ab, ist die Aufgabe für alle erledigt |
| Zugewiesene Aufgaben | Bleiben in ihrer Liste und erscheinen zusätzlich unter „Persönlich → Mir zugewiesen“ |
| Zähler am Menüpunkt | Offene Aufgaben der persönlichen Liste plus offene zugewiesene, jede einmal |
| Seitenleisten in Vorstand/Buchhaltung | Bleiben als Schnellansicht, mit Link „Alle Aufgaben“ |
| Gmail-Label | **Kein** Label. Das bräuchte die Berechtigung „alle Mails lesen und ändern“, die abschreckt |
| Titel | Der Betreff der Mail, kein eigenes Feld |
| Formular im Add-on | Ein Formular: Bereich, Projekt, Fällig, Priorität (Auswahl ohne Ladezeit), Zuweisen an, Notiz, ein Knopf |
| Gmail-Adresse ≠ Login-Adresse | Zurückgestellt. Vorerst muss die Gmail-Adresse die Anmelde-Adresse sein; später Konten umstellen oder ein eigenes Feld im Profil |
| Toolbar über Mails | Für Gmail-Add-ons nicht möglich, nur die Seitenleiste |

## Datenbank

Migration `supabase/migrations/20261216120000_tasks_email_assignees.sql`:

- `tasks` bekommt `notes` und die Mail-Herkunft (`source_kind`, `source_from`,
  `source_subject`, `source_snippet`, `source_date`, `source_message_id`).
- Ein Unique-Index auf `(project_id, source_message_id)` verhindert, dass
  dieselbe Mail doppelt im selben Projekt landet, wenn zwei Leute klicken.
- Neue Tabelle `task_assignees (task_id, user_id, assigned_by, assigned_at)`.
- Persönliche Listen brauchen keine neue Tabelle: Sie sind Boards mit dem
  Schlüssel `user:<userId>` in `task_projects`, mit dem Projekt „Eingang“.

## Rechte (`src/lib/tasks/boards.ts`)

- Nach außen heißt die persönliche Liste immer `personal`. `resolveBoard`
  macht daraus `user:<id>` der **echten** Anmeldung. Fremde `user:`-Boards
  werden abgelehnt.
- Verwaltungszugang = `hasVerwaltungAccess` in `src/app/[lang]/admin/ressorts.ts`.
- Eine Aufgabe sehen und abhaken darf, wer das Board sehen darf **oder** ihr
  zugewiesen ist. Zuweisen, löschen und neue Aufgaben anlegen geht nur mit
  Recht aufs Board.

## API

Weboberfläche (Session):

- `GET /api/tasks?board=personal|vorstand|buchhaltung`: Bei `personal` mit dem
  virtuellen Projekt „Mir zugewiesen“
- `POST /api/tasks` nimmt jetzt auch `assignees` und `notes`
- `PATCH /api/tasks/[id]` nimmt `done` und/oder `assignees`
- `GET /api/tasks/people`: Personen zum Zuweisen

Gmail-Add-on (`Authorization: Bearer TASKS_INBOUND_SECRET` plus Google-Identitäts-Token im Header `X-Konglo-Id-Token`; Header mit `X-Google-` entfernt Googles UrlFetch vermutlich):

- `GET /api/tasks/inbound/options`: Listen, Projekte, Personen
- `GET /api/tasks/inbound/status?messageId=`: Aufgaben zu einer Mail
- `POST /api/tasks/inbound`: anlegen (bei derselben Mail im selben Projekt kommt `duplicate: true`)
- `POST /api/tasks/inbound/done`: abhaken

Wer klickt, steht im Token, das Google signiert (`ScriptApp.getIdentityToken()`,
Scope `openid`). Der Server prüft es in `src/lib/tasks/google-identity.ts`:
Signatur gegen Googles Schlüssel, Aussteller, Ablauf, Empfänger
(`TASKS_INBOUND_GOOGLE_CLIENT_ID`, die Client-ID des Apps-Script-Projekts) und
bestätigte Mailadresse. So kann auch jemand, der das Secret aus dem geteilten
Projekt kennt, keine fremde Adresse angeben. Die Adresse muss zu einem Konto
mit Verwaltungszugang gehören, und es gelten dessen Rechte.

## Oberfläche

- `src/app/[lang]/admin/aufgaben/page.tsx`: Reiter je Liste, darunter
  `TaskRail` mit `variant="page"`. Die Projekte stehen als Karten im Raster.
- `TaskRail`: Briefsymbol und Namenskreise an der Aufgabe. Aufklappen zeigt
  Mail (Von, Betreff, Datum, Auszug, „In Gmail öffnen“), Notiz, Zuständige und wer sie wann erstellt hat. Abhaken nur über das Kästchen, ein Klick auf die Zeile öffnet die Details. Zuständige
  die sich dort auch ändern lassen.
- `TaskComposer`: Chip „Zuweisen“
- Menü: Zahl offener persönlicher Aufgaben samt mir zugewiesenen am Punkt „Aufgaben“ (jede einmal gezählt)

Link zur Mail: `https://mail.google.com/mail/u/0/#search/rfc822msgid:<Message-ID>`.
Er findet die Mail in jedem Postfach, das eine Kopie hat. Das ist bei
weitergeleiteten Vorstandsmails noch einmal zu testen.

## Gmail-Add-on

Code in `apps/gmail-addon/`, Einrichtung in dessen `README.md`.

Berechtigungen: die geöffnete Mail lesen, solange das Add-on benutzt wird,
Verbindung zu einem externen Dienst, die eigene Mailadresse und `openid` für
das Identitäts-Token.

## Inbetriebnahme

1. Migration einspielen
2. `TASKS_INBOUND_SECRET` auf dem Server setzen, nach dem ersten Öffnen des
   Add-ons auch `TASKS_INBOUND_GOOGLE_CLIENT_ID` (die Seitenleiste nennt den Wert)
3. Add-on nach `apps/gmail-addon/README.md` einrichten und verteilen
4. Testen: Mail erfassen, doppelt klicken, zuweisen, abhaken, Link zur Mail
   aus einem anderen Postfach öffnen

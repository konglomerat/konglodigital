# Stock-Tablet für 3D-Druck

Die Ansicht **3D-Druck** auf dem Arbeitsplatz und unter **Bestand** im E-Paper Shipping Tool nutzt `POST /api/printers/tablet`. Der bestehende Worker steuert die Drucker und prüft vor jedem Start den Leerlauf, Material, Düse und Druckbett. Das Tablet braucht keine Bambu- oder Supabase-Zugangsdaten. Die Kameraansicht nutzt die vorhandene Snapshot-Funktion ohne Bildanalyse. Nur für den ausgewählten Drucker wird nach jeder Antwort zehn Sekunden bis zur nächsten Aufnahme gewartet.

## Inbetriebnahme

1. Die vorhandene [Druckautomatik](printer-automation.md) einschließlich Produktionsmonitor einrichten. Die Migration `20261214120000_printer_tablet.sql` nach den bisherigen Druckermigrationen einspielen, dann die Anwendung aktualisieren.
2. Auf dem Server `PRINTER_TABLET_USER_ID` auf die UUID eines für den Betrieb verantwortlichen Kontos mit `ressort.admin` setzen. Die Berechtigung wird für jede Anfrage geprüft. `PRINTER_TABLET_TOKEN` mit einem eigenen zufälligen Geheimnis setzen, etwa mit `openssl rand -hex 32`. Denselben Wert als Secret im Stock-Dienst des gekoppelten Tablets einrichten. Jeder Besitzer dieses Tokens kann die Drucker des Kontos steuern und Ergebnisse bestätigen. Für den Entzug das Token auf dem Server wechseln und laufende Serien separat beenden.
   Alternativ kann das private, persistente Druckerverzeichnis `PRINTER_AUTOMATION_DATA_DIR` eine Datei `tablet.json` mit den Feldern `userId`, `token` und optional `inventoryViaTablet` enthalten (nur für den Dienst lesbar, Modus 0600). Die beiden Tablet-Umgebungsvariablen haben Vorrang.
3. Für die Buchung über das gekoppelte Tablet an beiden Enden `PRINTER_INVENTORY_VIA_TABLET=true` setzen (bei Dateikonfiguration auf dem Server `"inventoryViaTablet":true`). Der lokale Stock-Dienst prüft die Artikel und sendet ausschließlich Mengenbuchungen für OpenPaper-Bauteile. Er ruft offene Buchungen nach der Bewertung und jede Minute ab. Während das Tablet offline ist, bleiben sie gespeichert. Alternativ für eine Buchung direkt auf dem Server `PRINTER_INVENTORY_TOKEN` für die benötigten Mengenartikel in inventory.paperlesspaper.de einrichten. Der Zugang benötigt Leserechte auf die Artikel und den Bestand sowie `stock.manage`. Falls erforderlich `PRINTER_INVENTORY_ORGANIZATION_ID` setzen. Dieselbe Organisation wie in Stock verwenden. Den API-Schlüssel auf die benötigten Bauteile beschränken. Ein gesetzter Server-Schlüssel deaktiviert die Weiterleitung.
4. Die Übersicht und Kameras auf dem Tablet prüfen. Für reale Starts und Abbrüche muss die bestehende Drucker-Bridge die jeweilige Funktion unterstützen und `PRINTER_AUTOMATION_LIVE_ENABLED=true` gesetzt sein. Serien und Buchungen laufen über die vorhandenen regelmäßigen Aufrufe von `/api/internal/printer-automation/tick` und `/api/internal/printer-automation/monitor`. Bei einem Ausfall des Tablets bleiben freigegebene Serien aktiv.

## Abschlussfotos

Der Produktionsmonitor archiviert die bei Druckende aufgenommene JPEG-Datei im privaten `PRINTER_AUTOMATION_DATA_DIR`. Es ist dieselbe Aufnahme, die auch für die Werkstattbenachrichtigung vorgesehen ist. Der Versand der Nachricht kann unabhängig davon erfolgen. Für den Monitor und die Tablet-API dasselbe persistente Volume verwenden. Die Fotos bleiben für den Buchungsverlauf gespeichert. Speicherplatz und Aufbewahrung bei der Serverbetreuung berücksichtigen.

Die Anforderung `photo` verwendet die Produktions-ID. Der Server ermittelt daraus den Drucker und den Auftrag. Fotos werden nur beim passenden Abschluss im Leerlauf innerhalb von vier Minuten gespeichert. Ohne zugehörige Aufnahme antwortet die API mit HTTP 204. Das kann etwa bei älteren Ergebnissen, Kameraausfällen oder einer erst im Nachhinein synchronisierten Historie vorkommen. Eine erneute Abfrage lädt das archivierte Foto. Die Livekamera wird dafür nicht ausgelöst.

## Bedienung und Buchungsprüfung

Die Vorlagenliste lädt für sichtbare Einträge mit `thumbnail` jeweils die PNG-Vorschau der zum Druckermodell passenden Platte. Lokale Vorlagen verwenden `vorschau.png`, gespeicherte Vorlagen das eingebettete Bild aus der Druckdatei. Die Tablet-Route muss vor der neuen Oberfläche aktualisiert werden.

**Pause** und **Fortsetzen** senden nach Bestätigung `pause` und `resume` mit Drucker, Revision und aktueller Auftragskennung. Die Serie bleibt erhalten. Der Server prüft den aktuellen Druckzustand und verwirft veraltete Befehle.

Ein Start gibt dem Worker eine Serie von einer bis 100 Platten oder eine Endlosserie frei. Jede Platte erfordert die regulären Prüfungen. **Serie beenden** lässt die aktuelle Platte fertig drucken. **Stopp** beendet zuerst weitere Starts und fordert den Abbruch für den aktuell bestätigten Auftrag an. Bei unklarer Rückmeldung den Zustand am Drucker prüfen.

Die erste Bestätigung am Tablet verknüpft den exakten Bauteilnamen aus der Druckplatte mit einer Inventory-Artikel-ID. Diese Zuordnung gilt druckerübergreifend für künftige Bewertungen, auch im Web und am vorhandenen Druckterminal. Eindeutige Namen für verschiedene Varianten verwenden. Unverknüpfte Artikel anderer Werkstattprojekte bleiben in KongloDigital. Frühere Bestände werden nicht importiert. Bei einer falschen Zuordnung zuerst die betroffenen Bewertungen und Lagerbewegungen prüfen. Die Tabelle `printer_inventory_parts` ist ausschließlich serverseitig zugänglich.

Der Abschluss eines Drucks allein erzeugt keinen Wareneingang. Die Bestätigung schreibt die tatsächlich brauchbaren Stücke und die ausstehenden Lagerbewegungen in einer Transaktion. Eine spätere Änderung des Ergebnisses in KongloDigital erzeugt je Artikel nur die Differenz. Die Auftrags-ID steht im Buchungsgrund. Pro Artikel wird die älteste ausstehende Bewegung zuerst verarbeitet. Bleibt die Antwort aus, verwendet der Monitor beim nächsten Versuch dieselbe UUID als Idempotency-Key. Offene Buchungen nicht von Hand nachbuchen.

```sql
select seq, id, production_id, resource_id, delta, attempted_at
from public.printer_inventory_queue where booked_at is null order by seq;
```

Die Tests arbeiten mit lokalen Testdaten, einem separaten PostgreSQL-Cluster und simulierten Diensten.

```sh
node --test scripts/printer-automation-db.test.mjs
npx vitest run src/lib/printer-automation src/app/api/printers/tablet
```

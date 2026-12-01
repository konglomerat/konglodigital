# Druckterminal am STM32H735G-DK

Das Terminal lädt die Drucker und modellpassenden Vorlagen von digital.konglomerat.org. Die sechs Geräte sind auf dem Startbildschirm direkt erreichbar. Oben links führt „Zurück“ zur vorherigen Ansicht. Die Vorlagenauswahl zeigt vier große Kacheln mit den Bildern der jeweiligen Druckplatten pro Seite. Auch beim Wiederholen und vor dem Start ist das Druckbild sichtbar. Bei einem Druck prüft der Dienst die Datei, den aktuellen Druckerstatus und die Filamentzuordnung. Den Start bestätigt man auf dem Touchscreen. Eine bestätigte Leermeldung geht ins Telegram-Thema der Werkstatt.

Zum Buchen fertiger Teile am Touchscreen den Drucker auswählen und „Druck bewerten“ öffnen. Nach Auswahl des Auftrags zeigt „Gelungen“ die erkannte Stückzahl. Über „Stückzahl anpassen“ lässt sich pro Bauteil die Zahl der brauchbaren Stücke ändern. „Fehlgeschlagen“ erfasst einen Fehldruck mit null Teilen. „Bestand“ zeigt die auf dem Terminal und in KongloDigital gebuchten Teile aller Drucker.

## In der Werkstatt

Das Netzwerkkabel kommt in CN3. Das Board benötigt Strom und ein Netz mit DHCP und ausgehendem TCP-Port 7743 zum Terminaldienst. Oben rechts zeigt das Display die aktive Verbindung. Über LAN arbeitet es unabhängig vom Mac. Für USB den ST-LINK-Port CN15 mit dem eingerichteten Mac verbinden. Sein USB-Dienst übernimmt bei LAN-Ausfall. Beide Wege benutzen denselben Online-Katalog und dasselbe Auftragsjournal auf dem Server.

Die Anzeige nutzt Fira Sans aus dem Website-Projekt. Der Server lädt die Modellzuordnung in einer Anfrage. Historie und voraussichtlich benötigte Dateien lädt er im Hintergrund. Vor einem Start kontrolliert er die ausgewählte Datei und den Live-Status erneut. Bei einer unklaren Werkzeugzuordnung verweist das Terminal auf Bambu Studio.

## Firmware und Kopplung

Der Build benötigt das STM32CubeH7-SDK mit Commit `8ec3113d4039d30ba9dc2bf0cb6eefc756b48d06`, xPack ARM GCC 15.2.1, Python ab 3.12 und Pillow. Die Pfade für SDK, Compiler und Buildverzeichnis heißen `KONGLO_SDK`, `ARM_TOOLCHAIN_BIN` und `KONGLO_BUILD`. Der Build lädt lwIP, den ST-Ethernettreiber und Mbed TLS mit geprüften SHA-256-Summen. `TERMINAL_SERVER_IP` enthält die öffentliche IPv4-Adresse des Dienstes. `TERMINAL_PSK_FILE` verweist auf eine private Datei mit 32 zufälligen Bytes in Hexdarstellung. Der identische Schlüssel wird auf dem Server als Identität `konglo-display` provisioniert. Bei Änderung von IP oder Schlüssel die Firmware neu bauen.

Mit privater Dateimaske `umask 077` und `python build-firmware.py` bauen. Die erzeugten Binärdateien und das Buildverzeichnis enthalten den Geräteschlüssel. Vor dem Flashen die vorhandene Firmware sichern. Anschließend mit OpenOCD und ST-LINK das ELF schreiben und verifizieren.

Das MB1280-C01 ist der Fan-out-Adapter. ST dokumentiert RJ45 an CN3 und das separat erhältliche WLAN-Modul MXCHIP EXT-AT3080. [ST-Handbuch UM2679](https://www.st.com/resource/en/user_manual/um2679-discovery-kit-with-stm32h735ig-mcu-stmicroelectronics.pdf) · [ST-Anwendungsnotiz AN5534](https://www.st.com/resource/en/application_note/an5534-stm32h735gdk-firmware-upgrade-for-atbased-emw3080-wifi-module-stmicroelectronics.pdf)

## Server und USB-Dienst

Die Vorlagen für systemd und stunnel liegen in `systemd/`. stunnel authentifiziert jede Verbindung per TLS-PSK und übergibt sie an den privaten Unix-Socket von `hosted.py`. Der Python-Dienst benötigt pyserial und Pillow (unter Ubuntu `python3-serial` und `python3-pil`). Der unprivilegierte Systembenutzer `konglo-terminal` führt den Touchdialog und bei Bedarf das originale Bambu-Netzwerkplugin aus. `send.cpp` wird mit den von `build-sender.sh` geprüften Headern und den zum SDK passenden Bibliotheken für Linux x86-64 gebaut.

Die Serverkonfiguration liegt unter `KONGLO_TERMINAL_HOME/terminal.json`. Sie enthält `url`, `tokenFile`, `senderTokenFile`, `senderDirectory`, `bambuTokens`, `bridgeConfig` und `socket`. Der Webdienst und der lokale Sender verwenden eigene Schlüssel für Katalog und SDK-Anmeldung. Der Webdienst schreibt die SDK-Anmeldung atomar in das geschützte Verzeichnis `native-session` unter `PRINTER_AUTOMATION_DATA_DIR` (Eigentümer root, Gruppe konglo-terminal, Modus 2750). Der Sender liest es über den schreibgeschützten Bind-Mount der Unit. Eine Kamera-Bridge auf demselben Server kann die Datei explizit als `localSdkLoginPath` einbinden. Der SDK-Verbindungstest `terminal.py --probe DRUCKER_ID` ruft den Live-Status ab.

Am Mac benötigt `usb.py` Python ab 3.13 mit OpenSSL-PSK-Unterstützung und pyserial. In `~/Library/Application Support/Konglo-Druckterminal/terminal.json` stehen dafür `lanHost` und `lanKeyFile`. Der Dienst verbindet nur das ST-LINK-Gerät und gibt die Verbindung bei aktivem Ethernet frei.

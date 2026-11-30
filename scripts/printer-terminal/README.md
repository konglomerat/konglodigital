# Druckterminal am STM32H735G-DK

Das Touchdisplay zeigt Drucker des angemeldeten Bambu-Kontos. Nach der Druckerauswahl steht die letzte zuordenbare Katalogvorlage zuerst. Weitere Vorlagen sind nach Druckermodell gefiltert. Wer einen Druck auslöst, bestätigt vor Ort die freie, eingesetzte Platte. Das Terminal übergibt genau einen Auftrag an das originale Bambu-Netzwerkplugin. Drucker mit ungeklärter Werkzeug- oder Materialzuordnung bieten die Übergabe an Bambu Studio an. Das Ergebnis eines unterbrochenen Starts muss am Drucker geprüft werden. Eine Leermeldung sendet eine Textnachricht ins konfigurierte Telegram-Thema.

## Anschluss und lokaler Dienst

Das Display nutzt den ST-LINK-Port CN15. Der macOS-Dienst liest die Touchereignisse über USB und spricht per HTTPS mit der Webanwendung. Der Katalog umfasst die geslicten Vorlagen im privaten Verzeichnis `Druckvorlagen` und die hochgeladenen Vorlagen aus der Datenbank. Der Dienst benötigt Python mit pyserial 3.5, die lokale Docker-/Bambu-Umgebung des Kameradiensts und den mit `sh build-sender.sh "/absolutes/Zielverzeichnis"` gebauten Sender. Der Standardpfad ist `~/Library/Application Support/Konglo-Druckterminal`. Die SDK-Version wird beim Start geprüft.

In diesem Verzeichnis liegt `terminal.json` mit vier Feldern. `url` ist die Webadresse, `tokenFile` der lokale Pfad zum eigenen Geräteschlüssel, `bridgeConfig` die private JSON-Konfiguration des Kameradiensts und `bambuTokens` der lokale Anmeldespeicher des Bambu-Kontos. Der Server liest denselben Geräteschlüssel aus `PRINTER_TERMINAL_TOKEN` oder `terminal.token` im privaten Automationsverzeichnis. Die Web-API gibt weder Bambu- noch Telegram-Anmeldedaten an das Display aus. Den Dienst mit `python terminal.py` starten. `python terminal.py --probe DRUCKER_ID` prüft ausschließlich Anmeldung und Live-Status.

## Firmware und Netzwerk

`build-firmware.py` verwendet das gleiche STM32CubeH7-SDK (Commit `8ec3113d4039d30ba9dc2bf0cb6eefc756b48d06`) und dieselbe xPack-Toolchain 15.2.1 wie das Referenzprojekt „3D-Druck Infodisplay“. SDK und Compilerverzeichnis über `KONGLO_SDK` und `ARM_TOOLCHAIN_BIN` angeben. Das erzeugte `build/konglo-display.elf` lässt sich mit OpenOCD, ST-LINK und dem Target `stm32h7x` schreiben und verifizieren. Vor dem Austausch die vorhandene interne Firmware sichern.

Das abgebildete MB1280-C01 ist ein Fan-out-Adapter. Die RJ45-Buchse CN3 unterstützt 10/100-Mbit-Ethernet. Die aktuelle Firmware nutzt USB. Eigener LAN-Betrieb benötigt Netzwerktransport und Gerätekopplung auf dem STM32. Für direktes WLAN beschreibt ST das separate MXCHIP EXT-AT3080. [ST-Handbuch UM2679](https://www.st.com/resource/en/user_manual/um2679-discovery-kit-with-stm32h735ig-mcu-stmicroelectronics.pdf) · [ST-Anwendungsnotiz AN5534](https://www.st.com/resource/en/application_note/an5534-stm32h735gdk-firmware-upgrade-for-atbased-emw3080-wifi-module-stmicroelectronics.pdf)

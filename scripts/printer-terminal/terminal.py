"""Touch terminal for the ST-LINK USB port. Only an explicit touch can issue a command."""

import argparse
import hashlib
import json
import os
import secrets
import sqlite3
import threading
from concurrent.futures import ThreadPoolExecutor
from collections import OrderedDict
import subprocess
import sys
import tempfile
import time
import unicodedata
import uuid
import xml.etree.ElementTree as ET
import zipfile
from datetime import datetime
from zoneinfo import ZoneInfo
from pathlib import Path
from urllib.error import HTTPError
from urllib.parse import urlencode, urlparse
from urllib.request import HTTPRedirectHandler, Request, build_opener


MAX_FILE = 50 * 1024 * 1024
SUPPORT = Path(
    os.environ.get(
        "KONGLO_TERMINAL_HOME",
        Path.home() / "Library/Application Support/Konglo-Druckterminal",
    )
)


class Refusal(Exception):
    pass


class MissingResource(Refusal):
    pass


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def fetch(url, token, body=None, binary=False):
    headers = {
        "Authorization": "Bearer " + token,
        "Content-Type": "application/json",
        "Accept": "application/json",
        "User-Agent": "Konglo-Digital/1.0 (+https://digital.konglomerat.org)",
    }
    data = None if body is None else json.dumps(body).encode()
    try:
        with build_opener(NoRedirect()).open(
            Request(url, data=data, headers=headers), timeout=45
        ) as response:
            if binary:
                payload = response.read(MAX_FILE + 1)
                if len(payload) > MAX_FILE or hashlib.sha256(
                    payload
                ).hexdigest() != response.headers.get("X-Content-SHA256"):
                    raise Refusal("Druckdatei unvollstaendig")
                return payload
            return json.loads(response.read(2 * 1024 * 1024))
    except HTTPError as exc:
        if exc.code == 404:
            raise MissingResource("Vorlage oder Vorschau nicht gefunden") from None
        raise Refusal(
            {
                401: "Anmeldung pruefen",
                403: "Kein Zugriff",
                404: "Vorlage nicht gefunden",
                409: "Stand geändert. Liste neu öffnen.",
                503: "Dienst nicht verfuegbar",
            }.get(exc.code, "Dienst meldet Fehler " + str(exc.code))
        ) from None


def ascii_text(value):
    return " ".join(
        unicodedata.normalize("NFC", value)
        .encode("latin1", "replace")
        .decode("latin1")
        .split()
    )


def material_plan(file, plate, inventory):
    """Resolve only filament actually consumed on this plate to fresh reported trays."""
    if not inventory or not inventory.get("confirmed"):
        raise Refusal("Materialdaten fehlen")
    age = (
        time.time()
        - datetime.fromisoformat(
            inventory["observedAt"].replace("Z", "+00:00")
        ).timestamp()
    )
    if not -2 <= age <= 30:
        raise Refusal("Materialdaten veraltet")
    with zipfile.ZipFile(file) as z:
        xml = ET.fromstring(z.read("Metadata/slice_info.config"))
        cfg = json.loads(z.read("Metadata/project_settings.config"))
    plates = [
        p
        for p in xml.findall("plate")
        if any(
            m.get("key") == "index" and m.get("value") == str(plate)
            for m in p.findall("metadata")
        )
    ]
    if len(plates) != 1:
        raise Refusal("Plattendaten fehlen")
    filaments = [
        f
        for f in plates[0].findall("filament")
        if float(f.get("used_g", "0")) > 0 or float(f.get("used_m", "0")) > 0
    ]
    if not filaments:
        raise Refusal("Kein Filament in Druckdatei")
    metadata = {m.get("key"): m.get("value", "") for m in plates[0].findall("metadata")}
    diameters = [float(v) for v in cfg["nozzle_diameter"]]
    dual = cfg["printer_model"].upper().endswith("H2D")
    nozzle_info = []
    maps = metadata.get("filament_maps", "").split()
    used_tools = set()
    volumes = metadata.get("nozzle_volume_type", "").split()
    if dual:
        if (
            len(diameters) != 2
            or metadata.get("enable_filament_dynamic_map") != "false"
            or len(volumes) != 2
        ):
            raise Refusal("Werkzeugzuordnung in Bambu Studio")
        installed = {n["extruder"]: n["diameter"] for n in inventory.get("nozzles", [])}
        for physical, diameter in sorted(installed.items(), reverse=True):
            if physical not in (0, 1) or diameter not in (0.2, 0.4, 0.6, 0.8):
                raise Refusal("Unbekannte Duese am H2D")
            nozzle_info.append(
                {
                    "id": physical,
                    "type": None,
                    "flowSize": "standard_flow",
                    "diameter": diameter,
                }
            )
    elif len(diameters) != 1:
        raise Refusal("Werkzeugzuordnung in Bambu Studio")
    slots = inventory["slots"]
    mapping = [-1] * len(cfg["filament_ids"])
    mapping2 = [{"ams_id": 255, "slot_id": 255} for _ in mapping]
    info = [
        {"ams": -1, "targetColor": "", "filamentId": "", "filamentType": ""}
        for _ in mapping
    ]
    source = None
    labels = []
    for filament in filaments:
        i = int(filament.get("id", "0")) - 1
        color = filament.get("color", "").lstrip("#").upper()
        profile = filament.get("tray_info_idx", "")
        if (
            not 0 <= i < len(mapping)
            or not profile
            or len(color) != 6
            or cfg["filament_ids"][i] != profile
        ):
            raise Refusal("Filamentprofil unklar")
        if dual and (i >= len(maps) or maps[i] not in ("1", "2")):
            raise Refusal("Werkzeugzuordnung unklar")
        extruder = (1 if maps[i] == "1" else 0) if dual else 0
        nozzle = diameters[1 - extruder] if dual else diameters[0]

        if dual:
            if installed.get(extruder) != nozzle or volumes[1 - extruder] != "0":
                raise Refusal("Aktive Duese am H2D pruefen")
            used_tools.add((maps[i], nozzle, "Standard"))

        def matches(s):
            rgb = s.get("color", "").upper()
            same = rgb == color
            if color == "000000" and len(rgb) == 6:
                values = bytes.fromhex(rgb)
                same = max(values) <= 32 and max(values) - min(values) <= 8
            return (
                same
                and s["present"]
                and s["profile"] == profile
                and s["type"] == filament.get("type")
                and s["extruder"] == extruder
                and s["nozzle"] == nozzle
                and (s["source"] == "ams" or s["loaded"])
            )

        candidates = sorted(
            (s for s in slots if matches(s)),
            key=lambda s: (s["source"] != "ams", not s["loaded"], s["id"]),
        )
        if not candidates:
            raise Refusal("Passende Spule oder Duese fehlt")
        s = candidates[0]
        if source and source != s["source"]:
            raise Refusal("Gemischte Zufuhr in Bambu Studio")
        source = s["source"]
        mapping[i] = s["id"] if source == "ams" else -1
        labels.append(s["label"])
        mapping2[i] = (
            {"ams_id": s["id"] // 4, "slot_id": s["id"] % 4}
            if source == "ams"
            else {"ams_id": 254, "slot_id": 254}
        )
        info[i] = {
            "ams": s["id"],
            "sourceColor": color + "FF",
            "targetColor": s["color"] + "FF",
            "filamentId": profile,
            "filamentType": s["type"],
        }
        if dual:
            info[i]["nozzleId"] = extruder
    if dual:
        sliced_tools = {(n.get("extruder_id"), float(n.get("nozzle_diameter", "0")), n.get("volume_type"))
                        for n in plates[0].findall("nozzle")}
        if sliced_tools and sliced_tools != used_tools:
            raise Refusal("Widerspruechliche Werkzeugzuordnung auf der Platte")
    bed = {
        "Textured PEI Plate": "textured_plate",
        "Cool Plate": "cool_plate",
        "Engineering Plate": "eng_plate",
        "High Temp Plate": "hot_plate",
        "Smooth PEI Plate / High Temp Plate": "hot_plate",
        "Smooth PEI Plate": "hot_plate",
        "Cool Plate SuperTack": "supertack_plate",
    }.get(cfg.get("curr_bed_type"))
    if not bed:
        raise Refusal("Plattentyp in Bambu Studio pruefen")
    return {
        "ams": source == "ams",
        "mapping": json.dumps(mapping),
        "mappingInfo": json.dumps(info),
        "mapping2": json.dumps(mapping2),
        "nozzles": json.dumps(nozzle_info),
        "bedType": bed,
        "label": ", ".join(labels),
    }


def open_catalog_file(raw, dest):
    dest.write_bytes(raw)
    with zipfile.ZipFile(dest) as z:
        cfg = dest.with_name("config.3mf")
        with zipfile.ZipFile(cfg, "w", compression=zipfile.ZIP_DEFLATED) as out:
            for item in z.infolist():
                if item.filename.startswith("Metadata/") and not item.filename.endswith(
                    (".gcode", ".gcode.md5")
                ):
                    out.writestr(item.filename, z.read(item))
                elif item.filename in ("[Content_Types].xml", "_rels/.rels"):
                    out.writestr(item.filename, z.read(item))
    return cfg


def refresh_login(cfg):
    fetch(
        cfg["url"].rstrip("/") + "/api/internal/printer-automation/terminal-session",
        Path(cfg["senderTokenFile"]).read_text().strip(),
        {},
    )


def sdk_call(cfg, printer, directory, mode, params=None):
    camera = next(
        (
            p["camera"]
            for p in json.loads(Path(cfg["bridgeConfig"]).read_text())["printers"]
            if p["id"] == printer["id"]
            and p.get("camera", {}).get("type") == "bambu-cloud"
        ),
        None,
    )
    if not camera:
        raise Refusal("Bambu-Anbindung fehlt")
    native = cfg.get("senderDirectory")
    if native and cfg.get("senderTokenFile"):
        refresh_login(cfg)
    auth = json.loads(Path(cfg["bambuTokens"]).read_text())
    ttl = int(auth["expiresAt"] / 1000 - time.time())
    if ttl < 60:
        raise Refusal("Bambu-Anmeldung erneuern")
    profile = fetch(
        "https://api.bambulab.com/v1/user-service/my/profile", auth["token"]
    )
    devices = fetch(
        "https://api.bambulab.com/v1/iot-service/api/user/bind", auth["token"]
    )
    uid = str(profile.get("uidStr") or profile.get("uid") or "")
    if not uid or not any(
        d.get("dev_id") == printer["id"] for d in devices.get("devices", [])
    ):
        raise Refusal("Drucker ist nicht gekoppelt")
    login = {
        "command": "user_login",
        "data": {
            "token": auth["token"],
            "expires_in": str(ttl),
            "refresh_token": auth.get("refreshToken", ""),
            "refresh_expires_in": "31536000" if auth.get("refreshToken") else "0",
            "user": {
                "uid": uid,
                "name": profile.get("name", ""),
                "account": profile.get("account", ""),
                "avatar": profile.get("avatar", ""),
            },
        },
    }
    request = {
        "device": printer["id"],
        "printerName": printer["name"],
        "directory": "/job",
        "login": json.dumps(login),
        **(params or {}),
    }
    for key in ("file", "configFile"):
        if key in request:
            request[key] = "/job/" + Path(request[key]).name
    if not native:
        command = [
            camera["dockerPath"],
            "run",
            "--rm",
            "--init",
            "--platform",
            "linux/arm64",
            "--cap-drop",
            "ALL",
            "--security-opt",
            "no-new-privileges",
            "-i",
            "-e",
            "SSL_CERT_FILE=/etc/ssl/certs/ca-certificates.crt",
            "-e",
            "SSL_CERT_DIR=/etc/ssl/certs",
            "-e",
            "CURL_CA_BUNDLE=/etc/ssl/certs/ca-certificates.crt",
            "-v",
            camera["networkSdkDirectory"] + ":/sdk:ro",
            "-v",
            camera["certificateDirectory"]
            + ":/Applications/BambuStudio.app/Contents/Resources/cert:ro",
            "-v",
            str(SUPPORT / "druck-sender-linux") + ":/sender:ro",
            "-v",
            str(directory) + ":/job",
            "-w",
            "/job",
            camera["dockerImage"],
            "qemu-x86_64",
            "-L",
            "/amd64",
            "/sender",
            mode,
        ]
    environment = None
    if native:
        request["directory"] = str(directory)
        for key in ("file", "configFile"):
            if key in request:
                request[key] = str(directory / Path(request[key]).name)
        command = [str(Path(native) / "sender"), mode]
        environment = dict(
            os.environ,
            KONGLO_SDK_DIRECTORY=native,
            LD_LIBRARY_PATH=native,
            SSL_CERT_FILE="/etc/ssl/certs/ca-certificates.crt",
        )
    result = subprocess.run(
        command,
        env=environment,
        input=json.dumps(request) + "\n",
        text=True,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.PIPE,
        timeout=150,
    )
    if mode == "probe":
        import re

        for line in result.stderr.splitlines():
            if re.fullmatch(r"TERMINAL [a-z]+ -?[0-9]+", line):
                print(line, flush=True)
    if result.returncode in (10, 11, 12, 13, 14, 15, 16):
        raise Refusal(
            {
                10: "Bambu-Dienst nicht verfuegbar",
                11: "Bambu-Verbindung fehlt",
                12: "Kein Live-Status",
                13: "Drucker nicht frei",
                14: "Bambu-Anmeldung fehlt",
                15: "Material oder Duese am Drucker geaendert",
                16: "Drucker lehnt Bedienung fuer diesen Auftrag ab",
            }[result.returncode]
        )
    if result.returncode:
        raise RuntimeError("Druckergebnis unklar")


class Preload:
    """Share in-flight reads across screens and keep only two print files."""

    def __init__(self):
        self.pool = ThreadPoolExecutor(max_workers=3)
        self.lock = threading.Lock()
        self.entries = OrderedDict()

    def get(self, key, read, ttl):
        now = time.monotonic()
        with self.lock:
            entry = self.entries.get(key)
            if entry:
                timestamp, future = entry
                if not future.done() or (
                    now - timestamp < ttl and future.exception() is None
                ):
                    self.entries.move_to_end(key)
                    return future
            future = self.pool.submit(read)
            self.entries[key] = now, future
            self.entries.move_to_end(key)
            family = key[0]
            keys = [k for k in self.entries if k[0] == family]
            for old in keys[: -(2 if family == "file" else 32)]:
                self.entries.pop(old)
            return future


class Terminal:
    def __init__(self, cfg, port, cache=None):
        self.cache = cache if cache is not None else Preload()
        self.menu_refresh = None
        self.cfg, self.port = cfg, port
        self.url = cfg["url"].rstrip("/") + "/api/printers/terminal"
        u = urlparse(self.url)
        if u.scheme != "https" and not (
            u.scheme == "http" and u.hostname in ("localhost", "127.0.0.1", "::1")
        ):
            raise ValueError("HTTPS erforderlich")
        self.token = Path(cfg["tokenFile"]).read_text().strip()
        self.db = sqlite3.connect(SUPPORT / "auftraege.sqlite3")
        self.db.execute(
            "CREATE TABLE IF NOT EXISTS runs (job TEXT PRIMARY KEY, printer TEXT, template TEXT, time REAL, state TEXT)"
        )
        self.seq = secrets.randbelow(800000000) + 1
        self.actions = []

    def api(self, printer=None, fmt=None, template=None, body=None, *, offset=None, job=None):
        args = {
            k: v
            for k, v in (("printer", printer), ("format", fmt), ("template", template), ("offset", offset), ("job", job))
            if v is not None
        }
        return fetch(
            self.url + "?" + urlencode(args), self.token, body, fmt in ("file", "image")
        )

    def preview(self, template):
        printer = self.printer["id"]
        tid = template["id"]

        def load():
            from artwork import encode_preview, toolpath_preview

            try:
                image = self.api(printer, "image", tid)
            except MissingResource:
                if not template.get("plate"):
                    raise
                image = toolpath_preview(
                    self.api(printer, "file", tid), template["plate"]
                )
            return encode_preview(image)

        return self.cache.get(("preview", printer, tid), load, 300)

    def page(
        self,
        title,
        sub,
        rows,
        *,
        layout="LIST",
        primary=None,
        back=None,
        extra=None,
        images=None,
        featured=None,
    ):
        self.seq = (self.seq + 1) % 999999998 + 1
        self.menu_refresh = None
        self.check = None
        self.back = back
        self.featured = featured
        self.actions = [action for _, action in rows] + [None] * (6 - len(rows))
        self.actions.extend([extra[1] if extra else None, back])
        slots = dict(images or {})
        if featured:
            slots[8] = featured
            layout = "DETAIL"
        self.pictures = {slot: self.preview(t) for slot, t in slots.items()}
        self.bound = {}
        fields = [
            "VIEW",
            str(self.seq),
            layout,
            ascii_text(title)[:46],
            ascii_text(sub)[:64],
            "1" if back else "0",
            ascii_text(extra[0]) if extra else "",
            str(sum(1 << slot for slot in slots)),
        ]
        for i, (caption, action) in enumerate(rows):
            prefix = ("!" if i == primary else "+") if action else "~"
            fields.append(prefix + ascii_text(caption)[:62] if caption else "")
        self.port.write(
            ("\t".join(fields + [""] * (14 - len(fields))) + "\n").encode("latin1")
        )
        self.flush_pictures()

    def flush_pictures(self):
        for slot, future in self.pictures.items():
            if slot in self.bound or not future.done():
                continue
            key = "-" if future.exception() else future.result()[0]
            self.bound[slot] = key
            self.port.write(f"ART {self.seq} {slot} {key}\n".encode())

    def send_picture(self, event):
        if len(event) != 4 or event[1] != str(self.seq) or not event[2].isdigit():
            return
        slot = int(event[2])
        if self.bound.get(slot) != event[3] or event[3] == "-":
            return
        key, palette, runs = self.pictures[slot].result()
        lines = [f"PAL {self.seq} {slot} {key} {palette.hex()}\n"]
        for offset in range(0, len(runs), 192):
            lines.append(
                f"RUN {self.seq} {offset} {runs[offset : offset + 192].hex()}\n"
            )
        self.port.write("".join(lines).encode())

    def home(self):
        self.printers = self.cache.get(
            ("index",), lambda: self.api(fmt="index")["printers"], 60
        ).result()
        self.printer_page(0)
        for printer in self.printers:
            self.history(printer)

    def history(self, printer):
        return self.cache.get(
            ("history", printer["id"]), lambda: self.api(printer["id"]), 90
        )

    def printer_page(self, n):
        self.printer_offset = n
        has_more = len(self.printers) > 6
        size = 5 if has_more else 6
        rows = [
            (p["name"], lambda p=p: self.choose_printer(p))
            for p in self.printers[n : n + size]
        ]
        if has_more and n + size < len(self.printers):
            rows.append(("Weitere Drucker", lambda: self.printer_page(n + size)))
        self.page(
            "Drucker",
            "Gerät antippen",
            rows,
            layout="HOME",
            back=(lambda: self.printer_page(max(0, n - size))) if n else None,
            extra=("Alle leer", lambda: self.confirm_empty(None)),
        )

    def choose_printer(self, p):
        self.printer = p
        history = self.history(p)
        data = (
            history.result()
            if history.done() and not history.exception()
            else {"recent": []}
        )
        self.templates = p.get("templates", data.get("templates", []))
        known = {t["id"]: t for t in self.templates}
        recent = {
            j: t
            for j, t in self.db.execute(
                "SELECT job,template FROM runs WHERE printer=? AND state='accepted' ORDER BY time DESC",
                (p["id"],),
            )
        }
        last = None
        for job in data["recent"]:
            matched = job.get("template") or recent.get(job["name"])
            if matched in known:
                last = matched
                break
        if not last:
            row = self.db.execute(
                "SELECT template FROM runs WHERE printer=? AND state='accepted' ORDER BY time DESC LIMIT 1",
                (p["id"],),
            ).fetchone()
            last = row[0] if row else None
        self.last = known.get(last)
        self.printer_menu()
        if not history.done():
            self.menu_refresh = (history, lambda: self.choose_printer(p))
        for t in self.templates[:4]:
            self.preview(t)
        if self.last:
            self.file(p, self.last)

    def file(self, printer, template):
        return self.cache.get(
            ("file", printer["id"], template["id"]),
            lambda: self.api(printer["id"], "file", template["id"]),
            90,
        )

    def printer_menu(self):
        last = self.last
        rows = [
            ("Letzte Vorlage wiederholen", lambda: self.choose(last, self.printer_menu))
            if last
            else ("Keine vorherige Vorlage", None),
            ("Vorlage auswählen", lambda: self.template_page(0)),
            ("Als geleert melden", lambda: self.confirm_empty(self.printer)),
            ("Druck bewerten", lambda: self.production_list(0)),
        ]
        self.page(
            self.printer["name"],
            last["name"] if last else self.printer["model"],
            rows,
            primary=0 if last else 1,
            back=lambda: self.printer_page(self.printer_offset),
            images={0: last} if last else {},
        )

    def review_preview(self, template_id, title):
        if not template_id:
            return None
        return next(
            (t for t in self.templates if t["id"] == template_id),
            {"id": template_id, "name": title},
        )

    def production_list(self, offset):
        self.page(
            "Druck bewerten",
            "Offene Drucke werden geladen …",
            [],
            back=self.printer_menu,
        )
        result = self.api(self.printer["id"], "production", offset=offset)
        rows = []
        images = {}
        for index, job in enumerate(result["rows"]):
            moment = datetime.fromisoformat(
                job["finished_at"].replace("Z", "+00:00")
            ).astimezone(ZoneInfo("Europe/Berlin"))
            label = moment.strftime("%d.%m. %H:%M") + " · " + job["title"]
            rows.append(
                (label, lambda job=job: self.production_detail(job["id"], offset))
            )
            if job["template_id"]:
                images[index] = self.review_preview(job["template_id"], job["title"])
        if result["more"]:
            rows.append(("Weitere Drucke", lambda: self.production_list(offset + 4)))
        self.page(
            "Druck bewerten",
            self.printer["name"],
            rows or [("Keine offenen Drucke", None)],
            images=images,
            extra=("Bestand", lambda: self.production_stock(0, offset)),
            back=(
                (lambda: self.production_list(offset - 4))
                if offset
                else self.printer_menu
            ),
        )

    def production_stock(self, offset, origin):
        result = self.api(self.printer["id"], "stock", offset=offset)
        rows = [(f"{r['quantity']} × {r['part']}", None) for r in result["rows"]]
        self.page(
            "Produktionsbestand",
            "Bestätigte Teile aller Drucker",
            rows or [("Noch keine Teile gebucht", None)],
            extra=(
                ("Weiter", lambda: self.production_stock(offset + 4, origin))
                if result["more"]
                else None
            ),
            back=(
                (lambda: self.production_stock(offset - 4, origin))
                if offset
                else lambda: self.production_list(origin)
            ),
        )

    def production_detail(self, job_id, origin):
        parent = lambda: self.production_list(origin)
        self.page("Druck bewerten", "Stückzahl wird geladen …", [], back=parent)
        job = self.api(self.printer["id"], "production", job=job_id)
        parts = [dict(p) for p in job["items"]] or [
            {"name": job["part"], "quantity": 0}
        ]

        def save(outcome):
            items = [p for p in parts if p["quantity"] > 0] if outcome == "good" else []
            self.page("Bewertung speichern", job["title"], [], back=parent)
            self.api(
                body={
                    "action": "production",
                    "printer": self.printer["id"],
                    "id": job_id,
                    "outcome": outcome,
                    "items": items,
                }
            )
            title = (
                f"{sum(p['quantity'] for p in items)} Stück gebucht"
                if items
                else "Fehldruck erfasst"
            )
            self.page(
                title,
                job["title"],
                [
                    ("Weitere Drucke bewerten", lambda: self.production_list(0)),
                    ("Bestand ansehen", lambda: self.production_stock(0, 0)),
                ],
                back=self.printer_menu,
            )

        def failed():
            self.page(
                "Fehldruck erfassen?",
                job["title"],
                [("Ja, als fehlgeschlagen speichern", lambda: save("failed"))],
                back=review,
            )

        def adjust(index, value):
            part = parts[index]
            back = choose_part if len(parts) > 1 else review

            def apply():
                part["quantity"] = value
                back()

            rows = [
                (f"{value} gute Stücke übernehmen", apply),
                ("-1", lambda: adjust(index, value - 1)) if value else ("-1", None),
                (
                    ("+1", lambda: adjust(index, value + 1))
                    if value < 100000
                    else ("+1", None)
                ),
                (
                    ("-10", lambda: adjust(index, max(0, value - 10)))
                    if value
                    else ("-10", None)
                ),
                (
                    ("+10", lambda: adjust(index, min(100000, value + 10)))
                    if value < 100000
                    else ("+10", None)
                ),
            ]
            self.page("Stückzahl anpassen", part["name"], rows, primary=0, back=back)

        def choose_part(offset=0):
            if len(parts) == 1:
                return adjust(0, parts[0]["quantity"])
            rows = [
                (
                    f"{p['quantity']} × {p['name']}",
                    lambda i=i: adjust(i, parts[i]["quantity"]),
                )
                for i, p in enumerate(parts[offset : offset + 4], offset)
            ]
            self.page(
                "Bauteil wählen",
                job["title"],
                rows,
                extra=(
                    ("Weiter", lambda: choose_part(offset + 4))
                    if offset + 4 < len(parts)
                    else None
                ),
                back=(lambda: choose_part(offset - 4)) if offset else review,
            )

        def review():
            total = sum(p["quantity"] for p in parts)
            rows = [
                (
                    (f"Gelungen · {total} Stück buchen", lambda: save("good"))
                    if total
                    else ("Gute Stückzahl fehlt", None)
                ),
                ("Stückzahl anpassen" if total else "Stückzahl eingeben", choose_part),
                ("Fehlgeschlagen", failed),
            ]
            preview = self.review_preview(job["template"], job["title"])
            self.page(
                job["title"],
                self.printer["name"],
                rows,
                primary=0 if total else 1,
                featured=preview,
                back=parent,
            )

        review()

    def template_page(self, n):
        size = 4
        templates = self.templates[n : n + size]
        rows = [
            (t["name"], lambda t=t: self.choose(t, lambda: self.template_page(n)))
            for t in templates
        ]
        pages = (len(self.templates) + size - 1) // size
        self.page(
            "Vorlage auswählen",
            self.printer["name"] + (f" · {n // size + 1}/{pages}" if pages > 1 else ""),
            rows or [("Keine passende Vorlage", None)],
            layout="CARDS",
            images=dict(enumerate(templates)),
            back=(lambda: self.template_page(n - size)) if n else self.printer_menu,
            extra=(
                ("Weiter", lambda: self.template_page(n + size))
                if n + size < len(self.templates)
                else None
            ),
        )
        if n + size < len(self.templates):
            for t in self.templates[n + size : n + 2 * size]:
                self.preview(t)

    def confirm_empty(self, p):
        parent = self.printer_menu if p else self.home

        def send():
            self.page("Leermeldung", "Wird gesendet …", [])
            self.api(body={"action": "emptied", "printer": p["id"] if p else "all"})
            self.page(
                "In Telegram gemeldet",
                p["name"] if p else "Alle Drucker",
                [],
                back=parent,
            )

        self.page(
            "Leer melden?",
            p["name"] if p else "Alle Drucker",
            [("Ja, in Telegram melden", send)],
            primary=0,
            back=parent,
        )

    def choose(self, t, parent):
        p = self.printer
        self.page(t["name"], "Material und Drucker prüfen", [], back=parent, featured=t)
        download = self.file(p, t)
        status = self.cache.pool.submit(self.api, p["id"], "status")
        self.check = (
            download,
            status,
            lambda: self.review(p, t, parent, download.result(), status.result()),
        )

    def review(self, p, t, parent, raw, status):
        with tempfile.TemporaryDirectory(dir=SUPPORT) as directory:
            file = Path(directory) / "vorlage.gcode.3mf"
            file.write_bytes(raw)
            if not status["idle"]:
                raise Refusal("Drucker ist nicht im Leerlauf")
            try:
                plan = material_plan(file, t["plate"], status["inventory"])
            except Refusal as exc:
                self.page(
                    t["name"],
                    str(exc),
                    [
                        (
                            ("In Bambu Studio öffnen", lambda: self.studio(t, raw))
                            if sys.platform == "darwin"
                            else ("Profil in Bambu Studio prüfen", None)
                        ),
                    ],
                    back=parent,
                    featured=t,
                )
                return

        def start():
            self.page(t["name"], "Druckstart wird übermittelt", [], featured=t)
            self.start(p, t, raw, plan)

        self.page(
            p["name"],
            t["name"],
            [
                (plan["label"], None),
                ("Platte " + str(t["plate"]) + " frei und eingesetzt?", None),
                ("Ja, einmal drucken", start),
            ],
            primary=2,
            back=parent,
            featured=t,
        )

    def studio(self, t, raw):
        # Keep one content-addressed copy so Studio can finish loading asynchronously.
        target = SUPPORT / "studio"
        target.mkdir(mode=0o700, exist_ok=True)
        path = target / (hashlib.sha256(raw).hexdigest() + ".gcode.3mf")
        if not path.exists():
            path.write_bytes(raw)
        subprocess.run(["/usr/bin/open", "-a", "BambuStudio", str(path)], check=True)
        self.page(
            "Bambu Studio am Mac",
            self.printer["name"],
            [
                ("Dort Drucker und Platte wählen", None),
                ("Platte " + str(t["plate"]), None),
            ],
            back=self.printer_menu,
            featured=t,
        )

    def start(self, p, t, raw, confirmed):
        active = self.db.execute(
            "SELECT state,time FROM runs WHERE printer=? ORDER BY time DESC LIMIT 1",
            (p["id"],),
        ).fetchone()
        if active and active[0] == "pending":
            self.page(
                "Start ungeklart",
                "Auftrag am Drucker kontrollieren",
                [
                    ("Ergebnis am Drucker geprueft", lambda: self.resolve(p)),
                ],
                back=self.printer_menu,
                featured=t,
            )
            return
        if active and time.time() - active[1] < 90:
            raise Refusal("Vorheriger Start wird verarbeitet")
        with tempfile.TemporaryDirectory(dir=SUPPORT) as directory:
            d = Path(directory)
            file = d / "vorlage.gcode.3mf"
            current = self.api(p["id"], "file", t["id"])
            if hashlib.sha256(current).digest() != hashlib.sha256(raw).digest():
                raise Refusal("Vorlage geändert. Bitte neu auswählen.")
            conf = open_catalog_file(current, file)
            fresh = self.api(p["id"], "status")
            if not fresh["idle"]:
                raise Refusal("Drucker ist nicht im Leerlauf")
            plan = material_plan(file, t["plate"], fresh["inventory"])
            if plan != confirmed:
                raise Refusal("Material hat sich geaendert")
            job = "Konglo-" + uuid.uuid4().hex[:16]
            with self.db:
                self.db.execute(
                    "INSERT INTO runs VALUES (?,?,?,?,?)",
                    (job, p["id"], t["id"], time.time(), "pending"),
                )
            try:
                sdk_call(
                    self.cfg,
                    p,
                    d,
                    "print",
                    {
                        **plan,
                        "file": str(file),
                        "configFile": str(conf),
                        "plate": t["plate"],
                        "job": job,
                    },
                )
            except Refusal:
                with self.db:
                    self.db.execute(
                        "UPDATE runs SET state='rejected' WHERE job=?", (job,)
                    )
                raise
            with self.db:
                self.db.execute("UPDATE runs SET state='accepted' WHERE job=?", (job,))
        self.last = t
        self.page(
            "Druck übertragen",
            t["name"],
            [],
            back=self.printer_menu,
            featured=t,
        )

    def resolve(self, p):
        with self.db:
            self.db.execute(
                "UPDATE runs SET state='reviewed' WHERE printer=? AND state='pending'",
                (p["id"],),
            )
        self.printer_menu()

    def run(self):
        self.home()
        heartbeat = time.monotonic()
        display_confirmed = False
        while True:
            if self.menu_refresh:
                future, refresh = self.menu_refresh
                if future.done():
                    self.menu_refresh = None
                    if not future.exception():
                        refresh()
            if time.monotonic() - heartbeat > 5:
                self.port.write(b"ALIVE\n")
                heartbeat = time.monotonic()
            event = self.port.readline(128).decode("ascii", "replace").strip().split()
            if not display_confirmed and event == ["PAGE_OK", str(self.seq)]:
                print("Startansicht vom Display bestätigt", flush=True)
                display_confirmed = True
            if event[:2] == ["TERMINAL/1", "READY"]:
                self.home()
            self.flush_pictures()
            if event[:1] == ["NEED"]:
                self.send_picture(event)
                continue
            if (
                len(event) == 3
                and event[:2] == ["TOUCH", str(self.seq)]
                and event[2].isdigit()
            ):
                row = int(event[2])
                if row >= len(self.actions) or not self.actions[row]:
                    continue
                action = self.actions[row]
                self.actions = []
            elif self.check and all(f.done() for f in self.check[:2]):
                action = self.check[2]
                self.check = None
            else:
                continue
            try:
                action()
            except (
                Refusal,
                OSError,
                ValueError,
                KeyError,
                RuntimeError,
                zipfile.BadZipFile,
                ET.ParseError,
                subprocess.TimeoutExpired,
            ) as exc:
                message = (
                    str(exc)
                    if isinstance(exc, Refusal)
                    else "Ergebnis am Drucker pruefen"
                )
                self.page(
                    "Hinweis",
                    self.featured["name"] if self.featured else "",
                    [(message, None)],
                    back=self.back
                    or (self.printer_menu if self.featured else self.home),
                    featured=self.featured,
                )


def main():
    os.umask(0o077)
    parser = argparse.ArgumentParser()
    parser.add_argument("--config", type=Path, default=SUPPORT / "terminal.json")
    parser.add_argument("--probe", metavar="DRUCKER_ID")
    parser.add_argument("--refresh-login", action="store_true")
    args = parser.parse_args()
    cfg = json.loads(args.config.read_text())
    if args.refresh_login:
        refresh_login(cfg)
        return
    if args.probe:
        with tempfile.TemporaryDirectory(dir=SUPPORT) as directory:
            sdk_call(cfg, {"id": args.probe, "name": ""}, Path(directory), "probe")
        print("Bambu-Sitzung und Live-Status bestaetigt")
        return
    import serial
    from serial.tools.list_ports import comports

    while True:
        try:
            ports = [
                p.device for p in comports() if p.vid == 0x0483 and p.pid == 0x374E
            ]
            if len(ports) != 1:
                raise Refusal("Ein ST-LINK erforderlich")
            with serial.Serial(
                ports[0], 115200, timeout=0.5, write_timeout=2, exclusive=True
            ) as port:
                port.reset_input_buffer()
                port.write(b"\nPING\n")
                if not any(
                    port.readline(128).startswith(b"TERMINAL/1 READY") for _ in range(7)
                ):
                    raise Refusal("Terminal-Firmware fehlt")
                Terminal(cfg, port).run()
        except (OSError, ValueError, Refusal, RuntimeError) as exc:
            print(type(exc).__name__, file=sys.stderr, flush=True)
            time.sleep(5)


if __name__ == "__main__":
    main()

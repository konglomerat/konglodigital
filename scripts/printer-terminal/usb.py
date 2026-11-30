"""Forward only the paired ST-LINK serial port to the same authenticated online terminal."""

import json
import os
from pathlib import Path
import select
import socket
import ssl
import sys
import time

import serial
from serial.tools.list_ports import comports

from terminal import SUPPORT


def connect(config):
    key = bytes.fromhex(Path(config["lanKeyFile"]).read_text().strip())
    context = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
    context.check_hostname = False
    # Both ends authenticate with the provisioned device PSK and a PSK-only cipher.
    context.verify_mode = ssl.CERT_NONE
    context.minimum_version = context.maximum_version = ssl.TLSVersion.TLSv1_2
    context.set_ciphers("PSK-AES128-GCM-SHA256")
    context.set_psk_client_callback(lambda hint: ("konglo-display", key))
    raw = socket.create_connection((config["lanHost"], 7743), timeout=5)
    try:
        return context.wrap_socket(raw, server_hostname=config["lanHost"])
    except BaseException:
        raw.close()
        raise


def relay(port, remote):
    pending = bytearray()
    while True:
        ready, _, _ = select.select([port, remote], [], [], 1)
        if remote in ready or remote.pending():
            data = remote.recv(4096)
            if not data:
                return
            port.write(data)
        if port in ready:
            data = port.read(max(1, port.in_waiting))
            if not data:
                raise ConnectionError("USB getrennt")
            pending.extend(data)
            while b"\n" in pending:
                line, _, rest = pending.partition(b"\n")
                pending = bytearray(rest)
                if line in (b"LAN_ACTIVE", b"BOOT KONGLO/1"):
                    return
                remote.sendall(line + b"\n")
            if len(pending) > 1024:
                raise ValueError("Ungültige Geräteantwort")


def main():
    os.umask(0o077)
    config = json.loads((SUPPORT / "terminal.json").read_text())
    while True:
        try:
            ports = [p.device for p in comports() if (p.vid, p.pid) == (0x0483, 0x374E)]
            if len(ports) == 1:
                with serial.Serial(
                    ports[0], 115200, timeout=0.45, write_timeout=2, exclusive=True
                ) as port:
                    port.reset_input_buffer()
                    port.write(b"\nPING\n")
                    if any(
                        port.readline(128).startswith(b"TERMINAL/1 READY")
                        for _ in range(3)
                    ):
                        with connect(config) as remote:
                            relay(port, remote)
        except (OSError, ValueError) as exc:
            print(type(exc).__name__, file=sys.stderr, flush=True)
        time.sleep(2)


if __name__ == "__main__":
    main()

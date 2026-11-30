"""Single-device backend. stunnel authenticates the board before reaching this private socket."""

import json
import os
import socket
import time
import threading
from pathlib import Path
from select import select

from terminal import Preload, Refusal, SUPPORT, Terminal


class Stream:
    def __init__(self, conn):
        self.conn = conn
        self.buffer = bytearray()
        self.seen = time.monotonic()

    def write(self, data):
        self.conn.sendall(data)

    def readline(self, limit):
        if b"\n" not in self.buffer:
            if not select([self.conn], [], [], 0.3)[0]:
                if time.monotonic() - self.seen > 160:
                    raise ConnectionError("Terminal getrennt")
                return b""
            data = self.conn.recv(1024)
            if not data:
                raise ConnectionError("Terminal getrennt")
            self.buffer.extend(data)
            self.seen = time.monotonic()
        if len(self.buffer) > 2048:
            raise ValueError("Terminalzeile zu lang")
        line, separator, rest = self.buffer.partition(b"\n")
        if not separator:
            return b""
        self.buffer = bytearray(rest)
        return line[:limit] + separator


def serve(conn, cfg, cache):
    with conn:
        terminal = None
        try:
            conn.settimeout(3)
            terminal = Terminal(cfg, Stream(conn), cache)
            terminal.run()
        except (OSError, ValueError, Refusal, RuntimeError) as exc:
            print(type(exc).__name__, flush=True)
        finally:
            if terminal:
                terminal.db.close()


def main():
    os.umask(0o077)
    cfg = json.loads((SUPPORT / "terminal.json").read_text())
    cache = Preload()
    path = Path(cfg["socket"])
    path.unlink(missing_ok=True)
    with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as server:
        server.bind(str(path))
        server.listen(2)
        previous = None
        while True:
            conn, _ = server.accept()
            if previous:
                old_conn, thread = previous
                try:
                    old_conn.shutdown(socket.SHUT_RDWR)
                except OSError:
                    pass
                # Let any confirmed dispatch finish before handing over the same printer journal.
                thread.join()
            thread = threading.Thread(
                target=serve, args=(conn, cfg, cache), daemon=True
            )
            thread.start()
            previous = (conn, thread)


if __name__ == "__main__":
    main()

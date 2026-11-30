import threading
import unittest
from concurrent.futures import Future
from unittest.mock import Mock

from terminal import Preload, Terminal


class Navigation(unittest.TestCase):
    def test_six_printers_and_bulk_action_fit_on_home(self):
        app = Terminal.__new__(Terminal)
        app.seq, app.port = 10, Mock()
        app.printers = [{"id": str(n), "name": f"Gerät {n}"} for n in range(6)]
        app.choose_printer = Mock()
        app.printer_page(0)
        columns = (
            app.port.write.call_args.args[0].decode("latin1").rstrip("\n").split("\t")
        )
        self.assertEqual(columns[0], "GRID")
        self.assertEqual(len(columns), 11)
        self.assertIn("Gerät 5", columns[9])
        app.actions[5]()
        app.choose_printer.assert_called_once_with(app.printers[5])

    def test_preload_shares_pending_read_and_retries_failure(self):
        cache = Preload()
        self.addCleanup(cache.pool.shutdown)
        gate = threading.Event()
        read = Mock(side_effect=lambda: gate.wait(1))
        first = cache.get(("file", "p", "t"), read, 60)
        second = cache.get(("file", "p", "t"), read, 60)
        gate.set()
        self.assertIs(first, second)
        self.assertTrue(first.result())
        read.assert_called_once()
        key = ("history", "p")
        with self.assertRaises(ValueError):
            cache.get(key, Mock(side_effect=ValueError()), 60).result()
        self.assertEqual(cache.get(key, lambda: "online", 60).result(), "online")

    def test_history_in_flight_does_not_block_template_selection(self):
        app = Terminal.__new__(Terminal)
        app.port, app.db, app.seq = Mock(), Mock(), 1
        app.db.execute.return_value = []
        app.db.execute.side_effect = [[], Mock(fetchone=lambda: None)]
        history = Future()
        app.history = lambda p: history
        app.file = Mock()
        printer = {
            "id": "p",
            "name": "P2S rechts",
            "model": "P2S",
            "templates": [{"id": "t", "name": "Oberabstand", "plate": 1}],
        }
        app.choose_printer(printer)
        app.actions[1]()
        self.assertIn(b"Oberabstand", app.port.write.call_args.args[0])
        self.assertFalse(history.done())

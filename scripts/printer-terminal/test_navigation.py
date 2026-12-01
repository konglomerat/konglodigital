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
        self.assertEqual(columns[2], "HOME")
        self.assertEqual(columns[5:7], ["0", "Alle leer"])
        self.assertEqual(len(columns), 14)
        self.assertIn("Gerät 5", columns[13])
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
        app.preview = Mock(return_value=Future())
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
        self.assertIsNotNone(app.actions[7])
        self.assertEqual(set(app.pictures), {0})

    def test_back_from_detail_returns_to_same_page(self):
        app = Terminal.__new__(Terminal)
        app.seq, app.port = 3, Mock()
        app.printer = {"id": "p", "name": "P2S"}
        app.templates = [{"name": f"Teil {i}", "id": str(i)} for i in range(7)]
        app.preview = Mock(return_value=Future())
        app.file = Mock(return_value=Future())
        app.cache = Mock()
        app.template_page(0)
        app.actions[6]()
        app.actions[1]()
        self.assertEqual(app.featured["name"], "Teil 5")
        app.actions[7]()
        self.assertIn(b"Teil 4", app.port.write.call_args.args[0])
        self.assertIsNone(app.check)
        app.actions[7]()
        self.assertIn(b"Teil 0", app.port.write.call_args.args[0])

    def test_device_books_only_after_confirmation_and_keeps_each_part(self):
        app = Terminal.__new__(Terminal)
        app.seq, app.port = 6, Mock()
        app.printer = {"id": "p1", "name": "P2S"}
        app.production_list = Mock()
        app.api = Mock(
            return_value={
                "title": "Batteriefach",
                "id": "job",
                "template": None,
                "items": [
                    {"name": "Fach", "quantity": 9},
                    {"name": "Clip", "quantity": 2},
                ],
            }
        )
        app.production_detail("job", 0)
        self.assertIn(b"11 St", app.port.write.call_args.args[0])
        app.actions[2]()  # Failed? Back out, without submitting.
        app.actions[7]()
        app.actions[1]()  # Select part, reduce the number of good clips.
        app.actions[1]()
        app.actions[1]()
        app.actions[0]()
        app.actions[7]()
        self.assertEqual(app.api.call_count, 1)
        app.actions[0]()
        self.assertEqual(
            app.api.call_args.kwargs["body"],
            {
                "action": "production",
                "printer": "p1",
                "id": "job",
                "outcome": "good",
                "items": [
                    {"name": "Fach", "quantity": 9},
                    {"name": "Clip", "quantity": 1},
                ],
            },
        )

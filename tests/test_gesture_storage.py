from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase
from unittest.mock import patch

from backend import gestures


class GestureStorageTests(TestCase):
    def test_records_persist_and_bulk_import_preserves_current_edits(self):
        with TemporaryDirectory() as folder, patch.object(gestures, "DATABASE", Path(folder) / "lab.sqlite3"):
            binding = gestures.GestureBinding(
                id="open-1", name="Open palm", context="Workspace only",
                action="Open air canvas", examples=[[0.1] * 40] * 3,
            )
            gestures.import_browser("first", [binding])
            changed = binding.model_copy(update={"name": "Draw"})
            gestures.save("first", changed)
            gestures.import_browser("first", [binding])
            self.assertEqual(gestures.load("first"), [changed])
            self.assertEqual(gestures.load("second"), [])
            gestures.delete("second", binding.id)
            self.assertEqual(gestures.load("first"), [changed])
            gestures.delete("first", binding.id)
            self.assertEqual(gestures.load("first"), [])

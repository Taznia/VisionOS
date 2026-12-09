from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase
from unittest.mock import patch

from backend import gestures


class GestureStorageTests(TestCase):
    def test_migrates_one_previous_profile_to_the_local_workspace(self):
        with TemporaryDirectory() as folder, patch.object(gestures, "DATABASE", Path(folder) / "lab.sqlite3"):
            binding = gestures.GestureBinding(
                id="open-1", name="Open palm", context="Workspace only",
                action="Open air canvas", examples=[[0.1] * 40] * 3,
            )
            gestures.save("first", binding)
            gestures.migrate_local_profile()
            gestures.migrate_local_profile()
            self.assertEqual(gestures.load(gestures.LOCAL_PROFILE), [binding])
            self.assertEqual(gestures.load("first"), [])

    def test_keeps_multiple_previous_profiles_separate(self):
        with TemporaryDirectory() as folder, patch.object(gestures, "DATABASE", Path(folder) / "lab.sqlite3"):
            first = gestures.GestureBinding(
                id="open-1", name="Open palm", context="Workspace only",
                action="Open air canvas", examples=[[0.1] * 40] * 3,
            )
            second = first.model_copy(update={"name": "Draw"})
            gestures.save("first", first)
            gestures.save("second", second)
            gestures.migrate_local_profile()
            self.assertEqual(gestures.load(gestures.LOCAL_PROFILE), [])
            self.assertEqual(gestures.load("first"), [first])
            self.assertEqual(gestures.load("second"), [second])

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

"""No host launch. Check stable paths and safe ownership of disposable profiles."""
from pathlib import Path
import tempfile
import unittest

from host_desktop_lyrics import isolated_player


class IsolatedPlayerTests(unittest.TestCase):
    def test_reuse_path_with_fresh_contents(self):
        with tempfile.TemporaryDirectory() as root:
            with isolated_player(Path(root)) as first:
                (first / "old-state").touch()
                with self.assertRaises(FileExistsError):
                    with isolated_player(Path(root)):
                        self.fail("concurrent staging succeeded")
                self.assertTrue((first / "old-state").exists())
            with isolated_player(Path(root)) as second:
                self.assertEqual(first, second)
                self.assertEqual(list(second.iterdir()), [])
            self.assertFalse(first.exists())

    def test_exception_releases_directory(self):
        with tempfile.TemporaryDirectory() as root:
            with self.assertRaises(RuntimeError):
                with isolated_player(Path(root)) as player:
                    raise RuntimeError("staging failed")
            self.assertFalse(player.exists())


if __name__ == "__main__":
    unittest.main()

"""The dev autoreloader must not die when a reload dir cannot be scanned."""

import errno
import importlib
import threading
from collections.abc import Iterator
from pathlib import Path
from types import SimpleNamespace

import pytest
from uvicorn.supervisors.statreload import StatReload

from backend.server.dev import ResilientStatReload, install_resilient_reloader

# The `uvicorn.main` module, not the click command bound as the package attribute.
uvicorn_main = importlib.import_module("uvicorn.main")


def _reloader(*reload_dirs: Path) -> ResilientStatReload:
    """A reloader with only the config the file walk touches (no server start)."""
    reloader = ResilientStatReload.__new__(ResilientStatReload)
    reloader.config = SimpleNamespace(reload_dirs=list(reload_dirs))
    return reloader


def _raising_rglob(self: Path, pattern: str) -> Iterator[Path]:
    """`Path.rglob` failing lazily mid-walk, the way an EIO on a bind mount does."""
    yield from ()
    raise OSError(errno.EIO, "Input/output error", str(self))


def test_scans_python_files(tmp_path: Path) -> None:
    (tmp_path / "module.py").touch()
    (tmp_path / "notes.txt").touch()

    assert list(_reloader(tmp_path).iter_py_files()) == [(tmp_path / "module.py").resolve()]


def test_unreadable_dir_is_skipped_not_raised(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    """A bind-mount hiccup (EIO mid-rglob) drops the tick instead of killing the reloader."""
    good = tmp_path / "good"
    good.mkdir()
    (good / "module.py").touch()
    broken = tmp_path / "broken"
    broken.mkdir()

    original_rglob = Path.rglob

    def flaky_rglob(self: Path, pattern: str) -> Iterator[Path]:
        if self == broken:
            return _raising_rglob(self, pattern)
        return original_rglob(self, pattern)

    monkeypatch.setattr(Path, "rglob", flaky_rglob)

    assert list(_reloader(broken, good).iter_py_files()) == [(good / "module.py").resolve()]


def test_should_restart_survives_an_unreadable_dir(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    """The crash path itself: `should_restart` reports "no changes", it does not raise."""
    monkeypatch.setattr(Path, "rglob", _raising_rglob)

    reloader = _reloader(tmp_path)
    reloader.config.reload_delay = 0
    reloader.should_exit = threading.Event()
    reloader.mtimes = {}

    assert reloader.should_restart() is None


def test_install_replaces_the_stat_reloader(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(uvicorn_main, "ChangeReload", StatReload)

    install_resilient_reloader()

    assert uvicorn_main.ChangeReload is ResilientStatReload


def test_install_leaves_watchfiles_reloader_alone(monkeypatch: pytest.MonkeyPatch) -> None:
    class WatchFilesReload:
        pass

    monkeypatch.setattr(uvicorn_main, "ChangeReload", WatchFilesReload)

    install_resilient_reloader()

    assert uvicorn_main.ChangeReload is WatchFilesReload

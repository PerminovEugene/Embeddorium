"""Development entrypoint for the Embeddings Matcher API (autoreload).

Runs ``backend.server.main:app`` under uvicorn's autoreloader, but with a stat
reloader that survives transient I/O errors from the bind-mounted source tree.

uvicorn's ``StatReload.iter_py_files`` walks each ``--reload-dir`` with an
unguarded ``Path.rglob("*.py")``. When Docker's file-sharing layer hiccups
mid-scan the walk raises ``OSError: [Errno 5] Input/output error: '/app/...'``,
which escapes ``should_restart`` and kills the reloader process — taking the
whole API container down (uvicorn only guards the per-file ``stat()``, not the
directory walk). The very next scan usually succeeds, so we log the failed scan
and skip that tick instead of dying.

Production does not run with ``--reload``, so this module is dev-only.
"""

from __future__ import annotations

import argparse
import importlib
import logging
import os
from collections.abc import Callable, Iterator
from pathlib import Path
from socket import socket

import uvicorn
from uvicorn.config import Config
from uvicorn.supervisors.statreload import StatReload

logger = logging.getLogger(__name__)

# The module ``uvicorn.main``, not the click command of the same name that
# ``uvicorn/__init__.py`` binds as the package attribute (which is what plain
# ``uvicorn.main`` resolves to). ``uvicorn.run`` looks ``ChangeReload`` up on
# this module, so this is the object the patch below has to touch.
_uvicorn_main = importlib.import_module("uvicorn.main")

APP = "backend.server.main:app"
# Scope the watcher to the backend package so it never scans ui/node_modules
# (which churns during `npm ci`/builds and would otherwise make every scan race
# against files disappearing underneath it).
RELOAD_DIRS = ["backend"]


class ResilientStatReload(StatReload):
    """``StatReload`` that treats an unreadable reload dir as "nothing changed".

    Swallowing the error is the point here: a failed scan means we could not
    tell whether anything changed, not that the app is broken. Dropping the tick
    costs at most one reload cycle of latency, whereas propagating the ``OSError``
    ends the dev server.
    """

    def __init__(self, config: Config, target: Callable[[list[socket] | None], None], sockets: list[socket]) -> None:
        super().__init__(config, target, sockets)
        # Shows up in uvicorn's "Started reloader process [pid] using ..." line,
        # so the startup log says which watcher is actually running.
        self.reloader_name = "ResilientStatReload"

    def iter_py_files(self) -> Iterator[Path]:
        for reload_dir in self.config.reload_dirs:
            try:
                paths = list(reload_dir.rglob("*.py"))
            except OSError as exc:
                logger.warning("Reload scan of %s failed, retrying next tick: %s", reload_dir, exc)
                continue
            for path in paths:
                try:
                    yield path.resolve()
                except OSError as exc:
                    logger.debug("Skipping unresolvable path %s: %s", path, exc)


def install_resilient_reloader() -> None:
    """Point ``uvicorn.run``'s reloader at :class:`ResilientStatReload`.

    ``uvicorn.supervisors`` picks ``WatchFilesReload`` when ``watchfiles`` is
    installed and falls back to ``StatReload`` otherwise; only the fallback has
    the unguarded walk, so leave a watchfiles-based setup alone.
    """
    if _uvicorn_main.ChangeReload is StatReload:
        _uvicorn_main.ChangeReload = ResilientStatReload
    else:
        logger.info("watchfiles reloader in use, keeping %s", _uvicorn_main.ChangeReload.__name__)


def main() -> None:
    parser = argparse.ArgumentParser(description="Run the Embeddorium API with autoreload.")
    parser.add_argument("--host", default="0.0.0.0")
    parser.add_argument("--port", type=int, default=int(os.environ.get("SERVER_PORT", "8000")))
    parser.add_argument("--no-reload", action="store_true", help="Disable the autoreloader.")
    args = parser.parse_args()

    reload = not args.no_reload
    if reload:
        install_resilient_reloader()
    uvicorn.run(APP, host=args.host, port=args.port, reload=reload, reload_dirs=RELOAD_DIRS)


if __name__ == "__main__":
    main()

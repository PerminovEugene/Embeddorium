"""Per-URL file logging.

Every crawl target gets its own nested log folder (mirroring the discovery
chain: a link found inside a page's content logs into a subfolder of that
page's folder). ``crawl_target.log_dir`` holds the relative path; actors
activate it for the duration of one message via :func:`log_to`, and the
:class:`ContextRoutingFileHandler` installed on the root logger fans every
record out to the right file based on the current ``contextvars`` value.

When a ``pipeline_id`` is provided to :func:`log_to`, records land under
``<PIPELINE_RUNS_DIR>/<run-folder>/logs/<log_dir>/<leaf>.log`` instead of the
global ``LOG_ROOT``, where ``<run-folder>`` is ``<pipeline_id>`` optionally
suffixed with the run's slugified name (``<pipeline_id>__<name>``) once
:func:`register_pipeline_name` has recorded it. Without a ``pipeline_id`` the
fallback is the same ``LOG_ROOT`` directory as before, so nothing breaks for
call sites that do not thread a run identifier.

This makes per-URL routing transparent to actor code: handlers keep logging
via the normal ``logging`` module, and whichever file the *currently active*
context points at receives a copy of the record (stdout still gets
everything, unconditionally, via the existing ``StreamHandler``).
"""

from __future__ import annotations

import hashlib
import logging
import threading
from collections import OrderedDict
from contextlib import contextmanager
from contextvars import ContextVar, Token
from pathlib import Path
from typing import Iterator, Optional
from urllib.parse import urlparse

from backend.shared import config

# Keep nested paths filesystem-safe: cap each slug, and cap how deep the
# discovery chain may nest. Each folder name is a complete slug (never split),
# and deep chains drop whole leading folders rather than truncating mid-name.
_MAX_SLUG_LENGTH = 60
_HASH_SUFFIX_LENGTH = 8
_MAX_DEPTH = 12
# Cap the human-readable name suffix appended to a run folder so folder names
# stay filesystem-safe even for long run names.
_MAX_NAME_SLUG_LENGTH = 40
# Cap how many per-URL files the routing handler keeps open at once. A crawl
# visits thousands of URLs, and one open handle per URL exhausts the process
# (and, under a bind mount, the Docker file-sharing daemon's) fd limit. Records
# for a given target arrive in bursts, so a small LRU still hits the cache
# almost every time; evicted files reopen in append mode on their next record.
_MAX_OPEN_STREAMS = 64

LOG_ROOT: Path = Path(config.LOG_DIR)
PIPELINE_RUNS_DIR: Path = Path(config.PIPELINE_RUNS_DIR)

_current_log_dir: ContextVar[Optional[str]] = ContextVar(
    "current_log_dir", default=None
)
_current_pipeline_id: ContextVar[Optional[str]] = ContextVar(
    "current_pipeline_id", default=None
)

# Maps a ``pipeline_id`` to the on-disk folder name for its run
# (``<pipeline_id>`` or ``<pipeline_id>__<name-slug>``). Populated per worker
# process by the queue logging middleware once the run's name is resolved, and
# read by every consumer that builds a run-scoped path (log routing here, plus
# source-file writes). A missing entry falls back to the bare ``pipeline_id``,
# so nothing breaks before the name is registered (or when it can't be).
_pipeline_folder_names: dict[str, str] = {}
_folder_names_lock = threading.Lock()


def _slugify_name(name: str) -> str:
    """Turn a free-form run name into a short, filesystem-safe slug.

    Returns ``""`` when *name* carries no usable characters, signalling that no
    suffix should be appended to the folder.
    """
    slug = "".join(c if c.isalnum() else "_" for c in name.lower())
    while "__" in slug:
        slug = slug.replace("__", "_")
    slug = slug.strip("_")
    return slug[:_MAX_NAME_SLUG_LENGTH]


def register_pipeline_name(pipeline_id: str, name: Optional[str]) -> None:
    """Record the on-disk folder name for *pipeline_id* from its run *name*.

    Idempotent and deterministic: the same ``(pipeline_id, name)`` always maps
    to the same folder, so concurrent worker processes agree on where a run's
    logs and sources live. A blank or slug-empty *name* registers the bare
    ``pipeline_id`` (no suffix).
    """
    slug = _slugify_name(name) if name else ""
    folder = f"{pipeline_id}__{slug}" if slug else pipeline_id
    with _folder_names_lock:
        _pipeline_folder_names[pipeline_id] = folder


def run_folder_name(pipeline_id: str) -> str:
    """Return the on-disk folder name for *pipeline_id*'s run.

    ``<pipeline_id>__<name-slug>`` once the name has been registered, else the
    bare ``<pipeline_id>`` as a safe fallback.
    """
    with _folder_names_lock:
        return _pipeline_folder_names.get(pipeline_id, pipeline_id)


def _slugify(url: str) -> str:
    """Turn ``netloc + path`` into a short, filesystem-safe slug."""
    parsed = urlparse(url)
    raw = f"{parsed.netloc}{parsed.path}".lower().strip("/")
    slug = "".join(c if c.isalnum() else "_" for c in raw)
    while "__" in slug:
        slug = slug.replace("__", "_")
    slug = slug.strip("_") or "root"
    return slug[:_MAX_SLUG_LENGTH]


def build_log_dir(
    *, url: str, normalized_url: str, parent_log_dir: Optional[str] = None
) -> str:
    """Build the relative ``log_dir`` for a crawl target.

    The slug comes from ``url`` (human-readable); a short hash of
    ``normalized_url`` is appended to keep folder names collision-safe even
    when two URLs slugify to the same string. When ``parent_log_dir`` is
    given, the result is nested inside it, mirroring the discovery chain.
    """
    digest = hashlib.sha256(normalized_url.encode("utf-8")).hexdigest()
    leaf = f"{_slugify(url)}-{digest[:_HASH_SUFFIX_LENGTH]}"

    components = parent_log_dir.split("/") if parent_log_dir else []
    components.append(leaf)
    # Bound the path by nesting depth, dropping whole leading folders so every
    # surviving component stays a complete, valid slug (never split mid-name).
    return "/".join(components[-_MAX_DEPTH:])


@contextmanager
def log_to(
    log_dir: Optional[str], pipeline_id: Optional[str] = None
) -> Iterator[None]:
    """Activate per-URL file routing for the current context.

    ``log_dir`` selects the nested per-URL folder for this target; it is a
    no-op component when ``None`` (e.g. the target has none set yet).

    ``pipeline_id`` scopes the run root to
    ``<PIPELINE_RUNS_DIR>/<pipeline_id>/logs/``; when absent the global
    ``LOG_ROOT`` is used as the base.

    Either or both arguments may be ``None`` — callers can always wrap their
    handler body in this context manager unconditionally.
    """
    log_dir_token: Optional[Token] = None
    pipeline_id_token: Optional[Token] = None

    if log_dir is not None:
        log_dir_token = _current_log_dir.set(log_dir)
    if pipeline_id is not None:
        pipeline_id_token = _current_pipeline_id.set(pipeline_id)

    try:
        yield
    finally:
        if log_dir_token is not None:
            _current_log_dir.reset(log_dir_token)
        if pipeline_id_token is not None:
            _current_pipeline_id.reset(pipeline_id_token)


class ContextRoutingFileHandler(logging.Handler):
    """Routes log records to the right per-URL file.

    When a ``pipeline_id`` is active the target path is:
    ``<PIPELINE_RUNS_DIR>/<run-folder>/logs/<log_dir>/<leaf>.log``
    (``<run-folder>`` = ``<pipeline_id>`` or ``<pipeline_id>__<name>``; see
    :func:`run_folder_name`)

    Without a ``pipeline_id`` it falls back to:
    ``<log_root>/<log_dir>/<leaf>.log``
    (where ``log_root`` is the value passed to the constructor, defaulting
    to the module-level ``LOG_ROOT``).

    Both ``log_dir`` and ``pipeline_id`` are read from
    ``contextvars.ContextVar`` on every ``emit``, so concurrent dramatiq
    worker threads each route to their own file without interfering with one
    another. When no ``log_dir`` context is active the handler does nothing —
    stdout already covers that case.
    """

    def __init__(self, log_root: Path, formatter: logging.Formatter) -> None:
        super().__init__()
        self._log_root = log_root
        self.setFormatter(formatter)
        self._streams: "OrderedDict[Path, logging.TextIO]" = OrderedDict()
        self._lock = threading.Lock()

    def emit(self, record: logging.LogRecord) -> None:
        log_dir = _current_log_dir.get()
        if log_dir is None:
            return

        try:
            pipeline_id = _current_pipeline_id.get()
            file_path = self._file_path_for(log_dir, pipeline_id)
            message = self.format(record)
            # Look up and write under a single lock hold: releasing it in
            # between would let another thread evict and close the stream
            # before this one writes to it.
            with self._lock:
                stream = self._stream_for(file_path)
                stream.write(message + "\n")
                stream.flush()
        except Exception:
            self.handleError(record)

    def _file_path_for(self, log_dir: str, pipeline_id: Optional[str]) -> Path:
        if pipeline_id is not None:
            base = PIPELINE_RUNS_DIR / run_folder_name(pipeline_id) / "logs"
        else:
            base = self._log_root
        leaf = Path(log_dir).name
        return base / log_dir / f"{leaf}.log"

    def _stream_for(self, file_path: Path) -> "logging.TextIO":
        """Return an open append stream for *file_path*. Caller holds the lock.

        Keeps at most ``_MAX_OPEN_STREAMS`` handles open, evicting the least
        recently written file when the cache is full.
        """
        stream = self._streams.get(file_path)
        if stream is not None:
            self._streams.move_to_end(file_path)
            return stream

        file_path.parent.mkdir(parents=True, exist_ok=True)
        stream = file_path.open("a", encoding="utf-8")
        self._streams[file_path] = stream
        while len(self._streams) > _MAX_OPEN_STREAMS:
            _, evicted = self._streams.popitem(last=False)
            try:
                evicted.close()
            except Exception:  # a failed close must not lose the record
                pass
        return stream

    def close(self) -> None:
        with self._lock:
            for stream in self._streams.values():
                stream.close()
            self._streams.clear()
        super().close()


def install_file_routing(
    root_logger: logging.Logger, formatter: logging.Formatter
) -> None:
    """Attach the routing handler to ``root_logger`` exactly once."""
    already_installed = any(
        isinstance(handler, ContextRoutingFileHandler) for handler in root_logger.handlers
    )
    if already_installed:
        return

    handler = ContextRoutingFileHandler(LOG_ROOT, formatter)
    root_logger.addHandler(handler)

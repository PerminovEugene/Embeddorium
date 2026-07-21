"""Canonical raw/parsed source text is Dataset-owned on disk.

``write_source_file`` writes under ``<dataset_id>/<kind>/<source_id>/...`` in the
Dataset artifact tree, so a prepared corpus is reusable by any pipeline and is
never duplicated per run. ``read_source_file`` resolves those new paths and
falls back to the legacy per-pipeline-run tree so pre-split rows still read.
``delete_dataset_files`` removes a Dataset's whole artifact tree;
``delete_run_files`` only sweeps a run's logs.
"""

from __future__ import annotations

from pathlib import Path

import pytest

from backend.shared.pipeline import source_files


@pytest.fixture(autouse=True)
def _isolate(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setattr(source_files, "DATASETS_DIR", tmp_path / "datasets")
    monkeypatch.setattr(source_files, "PIPELINE_RUNS_DIR", tmp_path / "pipeline_runs")
    yield


def test_write_source_file_uses_dataset_namespace(tmp_path: Path) -> None:
    dataset_id = "ds-abc"
    rel = source_files.write_source_file(
        dataset_id=dataset_id,
        source_id="src-9",
        kind="parsed",
        content="normalised text",
        extension="txt",
    )

    assert rel == "ds-abc/parsed/src-9/content.txt"
    # Physically under tmp/datasets/{dataset_uuid}/parsed/... — the DoD layout.
    assert (
        tmp_path / "datasets" / "ds-abc" / "parsed" / "src-9" / "content.txt"
    ).read_text() == "normalised text"
    assert source_files.read_source_file(rel) == "normalised text"


def test_write_raw_uses_dataset_namespace(tmp_path: Path) -> None:
    rel = source_files.write_source_file(
        dataset_id="ds-1",
        source_id="src-1",
        kind="raw",
        content="<x/>",
        extension="xml",
    )
    assert rel == "ds-1/raw/src-1/content.xml"


def test_read_source_file_falls_back_to_legacy_pipeline_run_path(
    tmp_path: Path,
) -> None:
    # Simulate a pre-split artifact stored relative to PIPELINE_RUNS_DIR.
    legacy_rel = "run-7__old/sources/src-3/parsed/content.txt"
    legacy_abs = tmp_path / "pipeline_runs" / legacy_rel
    legacy_abs.parent.mkdir(parents=True)
    legacy_abs.write_text("legacy parsed text")

    # No file exists under the dataset root for this path, so the reader must
    # transparently resolve it against the legacy pipeline-run root.
    assert source_files.read_source_file(legacy_rel) == "legacy parsed text"


def test_delete_dataset_files_removes_the_whole_tree(tmp_path: Path) -> None:
    source_files.write_source_file(
        dataset_id="ds-del",
        source_id="s1",
        kind="parsed",
        content="a",
        extension="txt",
    )
    source_files.write_source_file(
        dataset_id="ds-keep",
        source_id="s1",
        kind="parsed",
        content="b",
        extension="txt",
    )

    source_files.delete_dataset_files("ds-del")

    assert not (tmp_path / "datasets" / "ds-del").exists()
    assert (tmp_path / "datasets" / "ds-keep").exists()


def test_delete_run_files_removes_only_run_logs(tmp_path: Path) -> None:
    pid = "11111111-1111-1111-1111-111111111111"
    runs = tmp_path / "pipeline_runs"
    named = runs / f"{pid}__my_run"
    (named / "logs").mkdir(parents=True)
    (named / "logs" / "a.log").write_text("x")
    other = runs / "22222222-2222-2222-2222-222222222222__other"
    other.mkdir(parents=True)

    source_files.delete_run_files(pid)

    assert not named.exists()
    assert other.exists()

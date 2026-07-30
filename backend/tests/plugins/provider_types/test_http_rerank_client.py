"""The Jina/Cohere rerank wire contract, as ``HttpRerankClient`` speaks it.

These pin the two things the search path depends on and cannot check for itself:
that a score comes back for *every* candidate, and that scores land on the input
positions rather than the response's own order. Both failures are invisible
downstream — the first degrades the whole rerank to a no-op, the second attaches
the right scores to the wrong chunks.
"""

from __future__ import annotations

import pytest

from backend.plugins.provider_types._http_rerank_client import HttpRerankClient


class _FakeResponse:
    def __init__(self, payload: dict, status_code: int = 200) -> None:
        self._payload = payload
        self.status_code = status_code

    def raise_for_status(self) -> None:
        return None

    def json(self) -> dict:
        return self._payload


class _FakeHttp:
    """Captures the request body and replays a canned rerank response."""

    def __init__(self, payload: dict, status_code: int = 200) -> None:
        self.payload = payload
        self.status_code = status_code
        self.sent: dict | None = None

    def post(self, path: str, json: dict) -> _FakeResponse:
        self.sent = json
        return _FakeResponse(self.payload, self.status_code)


def _client(
    payload: dict, status_code: int = 200
) -> tuple[HttpRerankClient, _FakeHttp]:
    client = HttpRerankClient(model="m", base_url="http://rerank:7997", path="rerank")
    http = _FakeHttp(payload, status_code)
    client._client = http  # type: ignore[assignment]
    return client, http


def test_scores_are_realigned_onto_the_input_positions() -> None:
    # Server answers best-first; the caller needs input order.
    payload = {
        "results": [
            {"index": 2, "relevance_score": 0.9},
            {"index": 0, "relevance_score": 0.5},
            {"index": 1, "relevance_score": 0.1},
        ]
    }
    client, _ = _client(payload)

    assert client.rerank("q", ["a", "b", "c"]) == [0.5, 0.1, 0.9]


def test_full_candidate_count_is_requested() -> None:
    """Servers that default to a small ``top_n`` would silently truncate."""
    payload = {"results": [{"index": i, "relevance_score": 1.0} for i in range(5)]}
    client, http = _client(payload)

    client.rerank("q", ["a", "b", "c", "d", "e"])

    assert http.sent is not None
    assert http.sent["top_n"] == 5
    assert http.sent["documents"] == ["a", "b", "c", "d", "e"]


def test_partial_coverage_is_an_error_not_a_zero_score() -> None:
    """Missing candidates must not be scored 0.0 and quietly buried."""
    payload = {"results": [{"index": 0, "relevance_score": 0.9}]}
    client, _ = _client(payload)

    with pytest.raises(ValueError, match="1/3"):
        client.rerank("q", ["a", "b", "c"])


def test_alternate_score_field_is_accepted() -> None:
    payload = {"results": [{"index": 0, "score": 0.42}]}
    client, _ = _client(payload)

    assert client.rerank("q", ["a"]) == [0.42]


def test_empty_input_skips_the_round_trip() -> None:
    client, http = _client({"results": []})

    assert client.rerank("q", []) == []
    assert http.sent is None


def test_a_missing_route_names_the_configuration_to_change() -> None:
    """404 is a config answer, not a transport one.

    Pointing a reranker at a server with no rerank route — an Ollama URL is the
    standing example — is the single most common way reranking silently degrades
    to retrieval order. httpx's own "404 Not Found" sends people hunting for a
    network fault, so the message has to name the endpoint and the two settings
    that could be wrong. It reaches the UI badge via ``RerankOutcome.error``.
    """
    client, _ = _client({}, status_code=404)

    with pytest.raises(ValueError, match="No rerank route") as exc:
        client.rerank("q", ["a"])

    message = str(exc.value)
    assert "http://rerank:7997/rerank" in message
    assert "Ollama" in message

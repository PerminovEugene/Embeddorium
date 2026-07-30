"""In-process reranking client that shuffles instead of scoring.

The reranking counterpart of ``mock/_embed_client.py``: it satisfies the same
:class:`~backend.shared.clients.rerank_client.RerankClient` protocol as
``provider_types/_http_rerank_client.py`` — ``rerank(query, texts) -> list[float]``,
one score per candidate, positionally aligned with the input — so the search
path drives it with no special-casing at all. It exists so the reranking stage
can be exercised end to end (config, stage snapshot, UI badge, result ordering)
without a rerank server running anywhere.

It shuffles rather than scores. A mock cannot judge relevance, and any
*plausible-looking* heuristic (candidate length, term overlap) would be worse
than useless here: it would read like a weak reranker and invite conclusions
about retrieval quality. A shuffle is unmistakably meaningless, and it still
exercises the one thing the stage is supposed to do — change the ordering it was
handed.

Underscore-prefixed so plugin discovery never imports it (see
``backend.plugins.provider_types.registry``), like every other concrete client.
"""

from __future__ import annotations

import logging
import random

log = logging.getLogger(__name__)


class MockRerankClient:
    """Assigns each candidate a score drawn from a random permutation.

    ``seed`` makes a run reproducible: ``None`` (the default) reshuffles on every
    call, an integer pins the permutation. Because there is nothing to score
    against, the permutation is a function of the seed and the *candidate count*
    only — the query text is not read — so the same seed and the same number of
    candidates always produce the same ordering.
    """

    def __init__(self, seed: int | None = None) -> None:
        self.seed = seed

    def rerank(self, query: str, texts: list[str]) -> list[float]:
        """Score each candidate in *texts* against *query*, at random.

        Returns one score per text, positionally aligned with the input list,
        exactly as ``HttpRerankClient.rerank`` does — the caller sorts and
        truncates, so no candidate may be dropped here. Scores are evenly spaced
        over ``(0, 1]`` and strictly descending along the shuffled order (the
        winner gets ``1.0``, the last gets ``1/len(texts)``), which keeps them
        distinct, positive and bounded for whatever normalization runs
        downstream.

        The protocol carries no ``top_n``/``top_k``: the search path needs a
        score for *every* candidate and applies ``reranker_top_k`` itself, so
        truncating here would leave the dropped rows carrying their stale
        retrieval scores. ``HttpRerankClient`` makes the same guarantee by
        sending ``top_n=len(texts)`` upstream.
        """
        count = len(texts)
        if not count:
            return []

        # A fresh RNG per call rather than one advanced across calls: it is what
        # makes a seeded client reproducible from the outside, instead of
        # depending on how many searches happened to run before this one.
        order = random.Random(self.seed).sample(range(count), count)
        scores = [0.0] * count
        for rank, index in enumerate(order):
            scores[index] = (count - rank) / count

        log.debug("mock rerank shuffled %d candidates (seed=%s)", count, self.seed)
        return scores

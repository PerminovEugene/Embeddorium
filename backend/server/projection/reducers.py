"""Dimensionality-reduction algorithms for the vector-space view.

Embeddings live in 384-4096 dimensions; a human can only look at 2 or 3. Every
reducer here answers the same question — "lay these vectors out on a plane (or
in a box) so that what was close stays close" — and they disagree about what
"close" should mean, which is exactly why the UI lets you switch between them:

* **PCA** is a linear projection onto the directions of greatest variance. It
  preserves *global* structure and gross distances, is deterministic, and is
  fast enough to be the default. It will happily collapse fine local structure
  that does not happen to line up with the top components.
* **t-SNE** optimises for *local* neighbourhoods. Clusters that PCA smears
  together separate cleanly, but the space between clusters is meaningless —
  never read distance between two t-SNE blobs as a similarity.
* **UMAP** is the middle ground, usually preserving more global layout than
  t-SNE at similar local quality.

Only PCA is guaranteed present (numpy is a hard server dependency). t-SNE needs
scikit-learn and UMAP needs ``umap-learn``; both are reported as unavailable
rather than raising at import, so a server without them still serves the view
with the algorithms it does have — and the UI only offers what the server can
actually run.

Every reducer is fitted on the *whole* point set in one call — query vectors,
result vectors and background vectors together. Projecting them separately, or
transforming the query through a basis fitted only on the corpus, would place
the query somewhere unrelated to the points it is being compared against; a
joint fit is what makes "the query sits inside this cluster" a true statement
about the layout.
"""

from __future__ import annotations

import inspect
from dataclasses import dataclass, field
from typing import Callable, Protocol

import numpy as np


class ReducerUnavailable(RuntimeError):
    """The requested algorithm's optional dependency is not installed."""


@dataclass(frozen=True)
class ReducerParam:
    """One tunable knob, described well enough for the UI to render a control."""

    name: str
    label: str
    default: float
    minimum: float
    maximum: float
    step: float
    description: str


class _Reduce(Protocol):
    def __call__(
        self, matrix: np.ndarray, dimensions: int, params: dict
    ) -> tuple[np.ndarray, dict]: ...


@dataclass(frozen=True)
class Reducer:
    id: str
    label: str
    description: str
    # Minimum number of points the algorithm needs before it can say anything.
    min_points: int
    params: tuple[ReducerParam, ...]
    run: _Reduce
    # Import probe: returns an unavailability reason, or None when usable.
    probe: Callable[[], str | None] = field(default=lambda: None)

    def availability(self) -> str | None:
        return self.probe()


# --------------------------------------------------------------------------- #
# PCA — pure numpy, always available.
# --------------------------------------------------------------------------- #


def _pca(matrix: np.ndarray, dimensions: int, params: dict) -> tuple[np.ndarray, dict]:
    """Project onto the top principal components via a thin SVD.

    Computed directly from the SVD of the centred matrix rather than by
    eigendecomposing a covariance matrix: for embeddings the dimension often
    exceeds the point count, where forming a d x d covariance is both slower and
    numerically worse than an SVD of the n x d data.
    """
    centred = matrix - matrix.mean(axis=0, keepdims=True)
    # full_matrices=False keeps the factors at min(n, d) columns — the only ones
    # that carry signal — instead of materialising a d x d basis.
    u, singular, _ = np.linalg.svd(centred, full_matrices=False)
    coords = u[:, :dimensions] * singular[:dimensions]

    total = float((singular**2).sum())
    explained = (
        ((singular[:dimensions] ** 2) / total).tolist() if total > 0 else []
    )
    # A degenerate input (fewer points than requested axes) yields fewer columns
    # than asked for; pad so every point still has a full coordinate triple.
    coords = _pad_to(coords, dimensions)
    return coords, {"explainedVariance": [round(v, 4) for v in explained]}


# --------------------------------------------------------------------------- #
# t-SNE — scikit-learn.
# --------------------------------------------------------------------------- #


def _probe_sklearn() -> str | None:
    try:
        import sklearn  # noqa: F401
    except ImportError:
        return "scikit-learn is not installed on the server"
    return None


def _tsne(matrix: np.ndarray, dimensions: int, params: dict) -> tuple[np.ndarray, dict]:
    try:
        from sklearn.manifold import TSNE
    except ImportError as exc:  # pragma: no cover - guarded by probe
        raise ReducerUnavailable(str(exc)) from exc

    points = matrix.shape[0]
    # Perplexity is roughly "how many neighbours each point should attend to";
    # scikit-learn rejects any value >= the point count, so a small result set
    # silently gets a smaller (still valid) perplexity instead of a 500.
    perplexity = float(params.get("perplexity", 30.0))
    perplexity = max(2.0, min(perplexity, (points - 1) / 3.0))

    kwargs = {
        "n_components": dimensions,
        "perplexity": perplexity,
        "learning_rate": "auto",
        # PCA init (rather than random) makes the embedding reproducible and
        # preserves more global structure — the usual recommendation.
        "init": "pca",
        "random_state": int(params.get("seed", 42)),
        "max_iter": int(params.get("iterations", 750)),
    }
    # scikit-learn renamed n_iter -> max_iter in 1.5; support both so the server
    # is not pinned to one minor version.
    if "max_iter" not in inspect.signature(TSNE.__init__).parameters:
        kwargs["n_iter"] = kwargs.pop("max_iter")

    coords = TSNE(**kwargs).fit_transform(matrix)
    return _pad_to(np.asarray(coords, dtype=float), dimensions), {
        "perplexity": round(perplexity, 2)
    }


# --------------------------------------------------------------------------- #
# UMAP — umap-learn (optional).
# --------------------------------------------------------------------------- #


def _probe_umap() -> str | None:
    try:
        import umap  # noqa: F401
    except ImportError:
        return "umap-learn is not installed on the server"
    return None


def _umap(matrix: np.ndarray, dimensions: int, params: dict) -> tuple[np.ndarray, dict]:
    try:
        import umap
    except ImportError as exc:  # pragma: no cover - guarded by probe
        raise ReducerUnavailable(str(exc)) from exc

    points = matrix.shape[0]
    neighbours = int(params.get("nNeighbors", 15))
    neighbours = max(2, min(neighbours, points - 1))
    coords = umap.UMAP(
        n_components=dimensions,
        n_neighbors=neighbours,
        min_dist=float(params.get("minDist", 0.1)),
        # Embeddings are stored L2-normalized, so cosine is the metric they were
        # indexed and searched under; using it here keeps the picture consistent
        # with what retrieval actually did.
        metric="cosine",
        random_state=int(params.get("seed", 42)),
    ).fit_transform(matrix)
    return _pad_to(np.asarray(coords, dtype=float), dimensions), {
        "nNeighbors": neighbours
    }


def _pad_to(coords: np.ndarray, dimensions: int) -> np.ndarray:
    """Right-pad with zero columns so the output always has *dimensions* axes."""
    if coords.shape[1] >= dimensions:
        return coords[:, :dimensions]
    padding = np.zeros((coords.shape[0], dimensions - coords.shape[1]))
    return np.hstack([coords, padding])


REDUCERS: dict[str, Reducer] = {
    reducer.id: reducer
    for reducer in (
        Reducer(
            id="pca",
            label="PCA",
            description=(
                "Linear projection onto the directions of greatest variance. "
                "Deterministic and fast; preserves global structure, so "
                "distances between far-apart points stay meaningful."
            ),
            min_points=2,
            params=(),
            run=_pca,
        ),
        Reducer(
            id="tsne",
            label="t-SNE",
            description=(
                "Preserves local neighbourhoods. Separates clusters far better "
                "than PCA, but the distance *between* clusters carries no "
                "meaning — read groupings, not gaps."
            ),
            min_points=10,
            params=(
                ReducerParam(
                    name="perplexity",
                    label="Perplexity",
                    default=30,
                    minimum=2,
                    maximum=100,
                    step=1,
                    description="Roughly how many neighbours each point attends to.",
                ),
                ReducerParam(
                    name="iterations",
                    label="Iterations",
                    default=750,
                    minimum=250,
                    maximum=2000,
                    step=50,
                    description="More iterations settle the layout further.",
                ),
            ),
            run=_tsne,
            probe=_probe_sklearn,
        ),
        Reducer(
            id="umap",
            label="UMAP",
            description=(
                "Local structure like t-SNE while retaining more of the global "
                "layout. Uses cosine distance, matching how the vectors were "
                "indexed and searched."
            ),
            min_points=10,
            params=(
                ReducerParam(
                    name="nNeighbors",
                    label="Neighbours",
                    default=15,
                    minimum=2,
                    maximum=100,
                    step=1,
                    description="Low values favour local detail, high values global shape.",
                ),
                ReducerParam(
                    name="minDist",
                    label="Min distance",
                    default=0.1,
                    minimum=0.0,
                    maximum=0.99,
                    step=0.05,
                    description="How tightly points are allowed to pack together.",
                ),
            ),
            run=_umap,
            probe=_probe_umap,
        ),
    )
}


def reduce_vectors(
    algorithm: str, vectors: list[list[float]], dimensions: int, params: dict
) -> tuple[list[list[float]], dict]:
    """Run *algorithm* over *vectors*, returning coordinates plus algorithm meta.

    Raises ``KeyError`` for an unknown algorithm and :class:`ReducerUnavailable`
    when the algorithm's optional dependency is missing — the caller turns those
    into 400/501 responses respectively.
    """
    reducer = REDUCERS[algorithm]
    unavailable = reducer.availability()
    if unavailable:
        raise ReducerUnavailable(unavailable)

    matrix = np.asarray(vectors, dtype=float)
    if matrix.shape[0] < 2:
        # One point has no layout to speak of; place it at the origin rather
        # than letting the algorithms divide by a zero spread.
        return [[0.0] * dimensions for _ in range(matrix.shape[0])], {}

    coords, meta = reducer.run(matrix, dimensions, params)
    return np.round(coords, 6).tolist(), meta

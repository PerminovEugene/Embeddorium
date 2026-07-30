"""Dimensionality-reduction algorithms for the vector-space view.

Embeddings live in 384-4096 dimensions; a human can only look at 2 or 3. Every
reducer here answers the same question — "lay these vectors out on a plane (or
in a box) so that what was close stays close" — and they disagree about what
"close" should mean, which is exactly why the UI lets you switch between them:

* **PCA** is a linear projection onto the directions of greatest variance. It
  preserves *global* structure and gross distances, is deterministic, and is
  fast enough to be the default. It will happily collapse fine local structure
  that does not happen to line up with the top components.
* **MDS** places points so that the *plotted* distances match the cosine
  distances as closely as one plane allows — the layout to read when the
  question is "how far apart are these really?".
* **Isomap** measures distance *along* the data manifold rather than through
  it, so a corpus that curves through embedding space unrolls instead of
  folding onto itself.
* **Spectral embedding** (Laplacian eigenmaps) cuts the neighbour graph at its
  weakest links; it answers "how many distinct topics are in here?" more
  directly than it answers "how far apart are they?".
* **t-SNE** optimises for *local* neighbourhoods. Clusters that PCA smears
  together separate cleanly, but the space between clusters is meaningless —
  never read distance between two t-SNE blobs as a similarity.
* **UMAP** is the middle ground, usually preserving more global layout than
  t-SNE at similar local quality.

Only PCA is guaranteed present (numpy is a hard server dependency). Everything
between MDS and t-SNE needs scikit-learn, and UMAP needs ``umap-learn``; those
are reported as unavailable rather than raising at import, so a server without
them still serves the view with the algorithms it does have — and the UI only
offers what the server can actually run.

Each reducer also declares how its output may be *read*: whether tick values on
the plotted axes mean anything (they do for PCA, whose axes are directions in
the original space; they do not for a manifold embedding, whose basis is
whatever the optimiser landed in), whether it is cheap enough to re-run on every
knob turn, and how many points it can take before it stops being interactive.
The UI renders axes, the Run button and the point cap from those declarations
rather than hardcoding a list of algorithm ids.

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
    # Axis naming for the plot. PCA's axes are ordered directions in the
    # original space, so "PC1" is a real thing and a tick value is a real
    # coordinate. A manifold embedding's axes are an arbitrary basis the
    # optimiser happened to settle in: naming them "Dim 1" and dropping the
    # numbers is the honest rendering, because a reader who measures along one
    # is measuring nothing.
    axis_prefix: str = "Dim"
    metric_axes: bool = False
    # Cheap enough to re-run on every knob turn? Superlinear algorithms wait for
    # an explicit Run rather than firing multi-second jobs on each keystroke.
    auto_run: bool = False
    # Point ceiling, where one exists. MDS is O(n^2) in memory and Isomap builds
    # a dense all-pairs geodesic matrix; past these sizes they stop being an
    # interactive control and start being a way to wedge the server.
    max_points: int | None = None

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
        return "scikit-learn is not installed on the server (pip install 'embeddorium[server]')"
    return None


def _neighbours(params: dict, points: int, default: int) -> int:
    """Clamp a neighbour count into what the point set can actually support.

    Every graph-based reducer here rejects a k at or above the point count. A
    small result set should quietly get a smaller (still valid) k rather than a
    500 that tells the user to go and do the arithmetic themselves.
    """
    return max(2, min(int(params.get("nNeighbors", default)), points - 1))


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
# MDS / Isomap / Spectral — scikit-learn, all reading distance the way retrieval
# does.
#
# Cosine is the metric the vectors were indexed and searched under, so it is the
# metric these layouts are built from too; a layout built on a different notion
# of "close" would be a picture of a different search.
# --------------------------------------------------------------------------- #


def _unit(matrix: np.ndarray) -> np.ndarray:
    """Row-normalise, so Euclidean distance *is* cosine distance up to a curve.

    For unit vectors ``||a - b||^2 == 2 * (1 - cos(a, b))``, i.e. the Euclidean
    ordering of pairs is exactly the cosine ordering. Embeddings are already
    stored L2-normalised, but normalising here means the reducers below can use
    scikit-learn's default Euclidean path — whose API is stable across versions,
    unlike the precomputed-dissimilarity one — without silently depending on
    that storage guarantee.
    """
    norms = np.linalg.norm(matrix, axis=1, keepdims=True)
    return matrix / np.where(norms == 0, 1.0, norms)


def _mds(matrix: np.ndarray, dimensions: int, params: dict) -> tuple[np.ndarray, dict]:
    """Metric MDS (SMACOF) over the unit-sphere distances.

    The one layout here whose *plotted* distances are meant to be read as
    distances: SMACOF minimises the discrepancy between them and the true
    pairwise distances. ``stress`` says how well that succeeded, and is returned
    so the UI can show when the layout is a poor fit rather than letting it be
    trusted unconditionally.
    """
    try:
        from sklearn.manifold import MDS
    except ImportError as exc:  # pragma: no cover - guarded by probe
        raise ReducerUnavailable(str(exc)) from exc

    kwargs = {
        "n_components": dimensions,
        "random_state": int(params.get("seed", 42)),
        # One restart, not scikit-learn's four: this runs behind an interactive
        # control, and a fourfold wall-clock cost for a marginally lower stress
        # is the wrong trade here.
        "n_init": 1,
        "max_iter": int(params.get("iterations", 300)),
        # Scale-free, so the number is comparable between runs of different size.
        "normalized_stress": True,
    }
    # scikit-learn 1.8 moved `init` onto the constructor and warns about its
    # default changing; older versions take it on `fit` only. Pin it where it
    # exists so the layout is reproducible and the warning stays quiet.
    if "init" in inspect.signature(MDS.__init__).parameters:
        kwargs["init"] = "random"

    model = MDS(**kwargs)
    coords = model.fit_transform(_unit(matrix))
    return _pad_to(np.asarray(coords, dtype=float), dimensions), {
        "stress": round(float(model.stress_), 4)
    }


def _isomap(matrix: np.ndarray, dimensions: int, params: dict) -> tuple[np.ndarray, dict]:
    """Isomap: MDS over *geodesic* distances along the neighbour graph.

    Where MDS measures straight through the space, this measures along the
    surface the data lies on. A corpus whose topics form a curved sheet in
    embedding space unrolls here instead of folding two distant regions on top
    of each other because they happen to be close through the middle.
    """
    try:
        from sklearn.manifold import Isomap
    except ImportError as exc:  # pragma: no cover - guarded by probe
        raise ReducerUnavailable(str(exc)) from exc

    neighbours = _neighbours(params, matrix.shape[0], 10)
    model = Isomap(n_components=dimensions, n_neighbors=neighbours)
    coords = model.fit_transform(_unit(matrix))
    return _pad_to(np.asarray(coords, dtype=float), dimensions), {
        "nNeighbors": neighbours,
        # How much of the geodesic structure survived the squeeze into 2/3 axes.
        "reconstructionError": round(float(model.reconstruction_error()), 4),
    }


def _spectral(matrix: np.ndarray, dimensions: int, params: dict) -> tuple[np.ndarray, dict]:
    """Laplacian eigenmaps over a k-nearest-neighbour graph.

    Optimises for *separation*, not distance: it cuts the neighbour graph at its
    weakest links, so distinct topics land in distinct blobs. Read the number of
    groups off this, never the gaps between them.
    """
    try:
        from sklearn.manifold import SpectralEmbedding
    except ImportError as exc:  # pragma: no cover - guarded by probe
        raise ReducerUnavailable(str(exc)) from exc

    neighbours = _neighbours(params, matrix.shape[0], 10)
    coords = SpectralEmbedding(
        n_components=dimensions,
        affinity="nearest_neighbors",
        n_neighbors=neighbours,
        random_state=int(params.get("seed", 42)),
    ).fit_transform(_unit(matrix))
    return _pad_to(np.asarray(coords, dtype=float), dimensions), {
        "nNeighbors": neighbours
    }


# --------------------------------------------------------------------------- #
# UMAP — umap-learn (optional).
# --------------------------------------------------------------------------- #


def _probe_umap() -> str | None:
    try:
        import umap  # noqa: F401
    except ImportError:
        # Actionable on purpose: umap-learn is a real extra (it drags in
        # numba/llvmlite, which is why it is not in the default server image),
        # so the honest message is how to add it, not that it is missing.
        return (
            "umap-learn is not installed on the server — install the optional "
            "extra with: pip install 'embeddorium[umap]'"
        )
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
            axis_prefix="PC",
            metric_axes=True,
            auto_run=True,
        ),
        Reducer(
            id="mds",
            label="MDS",
            description=(
                "Places points so the distances you see match the true cosine "
                "distances as closely as one plane allows. The layout to trust "
                "when the question is how far apart things really are."
            ),
            min_points=4,
            params=(
                ReducerParam(
                    name="iterations",
                    label="Iterations",
                    default=300,
                    minimum=50,
                    maximum=1000,
                    step=50,
                    description="More iterations lower the stress further.",
                ),
            ),
            run=_mds,
            probe=_probe_sklearn,
            # Quadratic in both memory and time — a full distance matrix plus a
            # SMACOF pass per iteration.
            max_points=1200,
        ),
        Reducer(
            id="isomap",
            label="Isomap",
            description=(
                "Measures distance along the data manifold rather than straight "
                "through it, so a corpus that curves through embedding space "
                "unrolls instead of folding onto itself."
            ),
            min_points=10,
            params=(
                ReducerParam(
                    name="nNeighbors",
                    label="Neighbours",
                    default=10,
                    minimum=2,
                    maximum=100,
                    step=1,
                    description="Graph degree. Too high short-circuits the manifold.",
                ),
            ),
            run=_isomap,
            probe=_probe_sklearn,
            max_points=3000,
        ),
        Reducer(
            id="spectral",
            label="Spectral",
            description=(
                "Cuts the neighbour graph at its weakest links, so distinct "
                "topics land in distinct blobs. Read the number of groups off "
                "this, not the gaps between them."
            ),
            min_points=10,
            params=(
                ReducerParam(
                    name="nNeighbors",
                    label="Neighbours",
                    default=10,
                    minimum=2,
                    maximum=100,
                    step=1,
                    description="Graph degree. Higher merges neighbouring groups.",
                ),
            ),
            run=_spectral,
            probe=_probe_sklearn,
            max_points=5000,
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
            max_points=8000,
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

    Raises ``KeyError`` for an unknown algorithm, :class:`ReducerUnavailable`
    when the algorithm's optional dependency is missing, and ``ValueError`` when
    the point set exceeds what the algorithm can handle interactively — the
    caller turns those into 400/501/400 responses respectively.
    """
    reducer = REDUCERS[algorithm]
    unavailable = reducer.availability()
    if unavailable:
        raise ReducerUnavailable(unavailable)

    if reducer.max_points is not None and len(vectors) > reducer.max_points:
        raise ValueError(
            f"{reducer.label} is quadratic in the point count and is capped at "
            f"{reducer.max_points} points; this selection has {len(vectors)}. "
            "Lower the context cap or switch to PCA."
        )

    matrix = np.asarray(vectors, dtype=float)
    if matrix.shape[0] < 2:
        # One point has no layout to speak of; place it at the origin rather
        # than letting the algorithms divide by a zero spread.
        return [[0.0] * dimensions for _ in range(matrix.shape[0])], {}

    coords, meta = reducer.run(matrix, dimensions, params)
    return np.round(coords, 6).tolist(), meta

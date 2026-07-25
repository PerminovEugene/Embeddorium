"""Bundled **example** rendering profiles — custom, domain-specific, not core.

Embeddorium's XML → markdown renderer is domain-agnostic: it renders any
document with no profile at all. The modules in this package are *examples* of
how to teach the renderer one particular schema's conventions. They are not part
of the generic engine, ship only as references, and can be deleted without
affecting how any other document renders.

:mod:`.juurakt` is the reference example — it handles the Estonian legal-act
(``Juurakt``) schema. Copy it as a starting point for your own schema profile;
see ``../README.md`` for the how-to.
"""

from __future__ import annotations

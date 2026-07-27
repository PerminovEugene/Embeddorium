"""**Custom** rendering profiles — domain-specific, not part of the core.

Embeddorium's XML → markdown renderer is domain-agnostic: it renders any
document with no profile at all. The modules in this package are *custom*
profiles that teach the renderer one particular schema's conventions. They are
not part of the generic engine, ship only as references, and can be deleted
without affecting how any other document renders.

This is the ``custom/`` folder for the parse-source actor's XML renderer — the
conventional home for custom XML rendering profiles.

:mod:`.juurakt` is the reference example: it handles the Estonian legal-act
(``Juurakt``) schema. Copy it as a starting point for your own schema profile;
see ``../README.md`` for the how-to.
"""

from __future__ import annotations

"""**Custom** chunker plugins — domain-specific, not part of the core.

This is the ``custom/`` folder for the chunk-document actor: the conventional
home for chunkers tailored to one document schema or domain. They are discovered
exactly like the built-in chunkers (``pkgutil.walk_packages``), ship only as
references, and can be deleted without affecting any generic chunker.

:mod:`.juurakt_act` is the reference example — a structure-aware chunker for
Estonian legal acts (the ``Juurakt`` schema). It pairs with the custom XML
rendering profile in
``parse_source/xml_markdown/profiles/custom/juurakt.py``. See
``docs/plugins.md`` for the end-to-end example.
"""

from __future__ import annotations

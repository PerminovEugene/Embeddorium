"""Shared helper for pulling a human-readable title out of raw document XML.

``extract_document_title`` returns a best-effort title for any XML document. It
is shared because two unrelated consumers need it without depending on each
other's internals: the ``filter_documents`` actor (to obtain a document title
for keyword filtering) and the ``parse_source`` XML format parser (to render the
title as a heading). Keeping it here lets ``filter_documents`` stay clear of the
``parse_source`` plugin internals.

Title detection is schema-agnostic: it reuses the same analysis the XML renderer
runs, so no vocabulary is hard-coded here. A conventionally named title element
(``title``, ``name``, ``heading``, ...) is picked up generically, and any
schema-specific rule (e.g. the Estonian legal-act ``pealkiri``) lives in that
package's rendering profiles rather than in this module.
"""

from __future__ import annotations

from backend.plugins.parse_source.xml_markdown import XmlParseError, build_document


def extract_document_title(content: str) -> str:
    """Return the document's title, or ``""`` when it has none or isn't XML.

    Non-XML input (e.g. HTML web pages) and titleless documents both yield
    ``""``; callers fall back to matching the body text in that case.
    """
    try:
        document, _ = build_document(content)
    except XmlParseError:
        return ""
    return document.title

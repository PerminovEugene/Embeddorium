"""CUSTOM chunker — Estonian legal acts (``Juurakt`` schema).

This is a **custom example** plugin, not part of Embeddorium's domain-agnostic
core. It demonstrates a structure-aware chunker paired with a custom parser: it
consumes the markdown produced by the ``Juurakt`` XML rendering profile
(``parse_source/xml_markdown/profiles/custom/juurakt.py``) and splits it at the
natural legal retrieval unit — one chunk per ``§`` section (``paragrahv``) —
rather than by a blind character window.

Why a custom chunker at all: an act's ``§`` section is the unit lawyers cite and
search for. A generic size-based splitter would cut mid-section or merge
unrelated ``§``s; this keeps each section whole and, optionally, prepends the act
title and enclosing chapter so an isolated section chunk still carries the
context needed to make sense of it in a retrieval hit.

The profile renders an act as a markdown heading hierarchy:

    # <Act title>
    ## metaandmed        (metadata — not searchable legal content)
    ## sisu              (body)
    ### peatykk — <n> <Chapter title>
    #### paragrahv — § <n>. <Section title>
    ##### loige — (<n>)  (subsections)

So a ``§`` section is exactly one ``#### `` block plus every ``##### `` line under
it. Content that is not inside a ``#### `` block (title, metadata, chapter intros)
becomes context, never its own chunk. If the input has no ``#### `` sections (not
an act, or raw fallback text), the whole document is returned as a single chunk
so nothing is lost.
"""

from __future__ import annotations

from backend.plugins._fields import FieldSpec
from backend.plugins.chunkers.base import Chunk, Chunker, ChunkerConfig, ChunkInput

# Heading prefixes emitted by the Juurakt profile. Matching on the markdown the
# profile produces (rather than re-parsing XML) keeps all Juurakt vocabulary in
# the one profile module; this chunker only knows the *shape* of that markdown.
_TITLE_PREFIX = "# "
_CHAPTER_PREFIX = "### "
_SECTION_PREFIX = "#### "

CHUNK_ACT_SECTION = "act_section"


class JuuraktActChunker(Chunker):
    config = ChunkerConfig(
        name="juurakt_act",
        label="Estonian legal act (Juurakt)",
        description=(
            "Structure-aware chunker for Estonian legal acts: one chunk per § "
            "section, optionally prefixed with the act title and chapter. "
            "Consumes the markdown produced by the Juurakt XML profile."
        ),
        restrictions="Expects markdown from the Juurakt XML rendering profile.",
        accepted_input_formats=("markdown",),
        fields=[
            FieldSpec(
                key="include_context",
                label="Prefix each section with act title and chapter",
                type="checkbox",
                default=True,
            )
        ],
    )

    def chunk(self, ctx: ChunkInput) -> list[Chunk]:
        if not ctx.text.strip():
            return []

        include_context = bool(self._get("include_context"))
        lines = ctx.text.splitlines()

        act_title = ""
        chapter = ""
        sections: list[dict] = []
        current: dict | None = None

        for line in lines:
            if line.startswith(_SECTION_PREFIX):
                current = {
                    "heading": _heading_text(line, _SECTION_PREFIX),
                    "chapter": chapter,
                    "body": [line],
                }
                sections.append(current)
            elif line.startswith(_CHAPTER_PREFIX):
                chapter = _heading_text(line, _CHAPTER_PREFIX)
                current = None  # chapter intro is context, not its own chunk
            elif line.startswith(_TITLE_PREFIX) and not act_title:
                act_title = _heading_text(line, _TITLE_PREFIX)
                current = None
            elif current is not None:
                current["body"].append(line)

        if not sections:
            # Not an act (or raw fallback text): keep the document in one piece.
            return [Chunk(text=ctx.text.strip())]

        return [
            _build_chunk(section, act_title=act_title, include_context=include_context)
            for section in sections
        ]


def _heading_text(line: str, prefix: str) -> str:
    return line[len(prefix) :].strip()


def _build_chunk(section: dict, *, act_title: str, include_context: bool) -> Chunk:
    body = "\n".join(section["body"]).strip()
    chapter = section["chapter"]

    if include_context:
        context = "\n".join(part for part in (act_title, chapter) if part)
        text = f"{context}\n\n{body}".strip() if context else body
    else:
        text = body

    metadata: dict[str, str] = {"section": section["heading"]}
    if act_title:
        metadata["act_title"] = act_title
    if chapter:
        metadata["chapter"] = chapter

    return Chunk(text=text, chunk_type=CHUNK_ACT_SECTION, metadata=metadata)

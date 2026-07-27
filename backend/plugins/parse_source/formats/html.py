"""HTML parser: extract readable Markdown and crawl links independently."""

from __future__ import annotations

import re
from html.parser import HTMLParser
from urllib.parse import urldefrag, urljoin, urlsplit

from backend.plugins.parse_source.formats.base import FormatParser, FormatParserConfig
from backend.plugins.structured_data import ParsedDocument, ParsedLink
from backend.shared.content_type import APPLICATION_XHTML_XML, TEXT_HTML


class _AnchorParser(HTMLParser):
    """Collect HTTP(S) anchors without coupling discovery to text cleanup."""

    def __init__(self, base_url: str) -> None:
        super().__init__(convert_charrefs=True)
        self._base_url = base_url
        self._anchors: list[tuple[str | None, list[str]]] = []
        self._links: list[ParsedLink] = []
        self._seen: set[str] = set()

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        attributes = dict(attrs)
        if tag == "a":
            self._anchors.append((attributes.get("href"), []))
            return
        if tag == "img" and self._anchors:
            alt = attributes.get("alt")
            if alt:
                self._anchors[-1][1].append(alt)

    def handle_data(self, data: str) -> None:
        if self._anchors:
            self._anchors[-1][1].append(data)

    def handle_endtag(self, tag: str) -> None:
        if tag == "a" and self._anchors:
            self._finish_anchor()

    def finish(self) -> tuple[ParsedLink, ...]:
        while self._anchors:
            self._finish_anchor()
        return tuple(self._links)

    def _finish_anchor(self) -> None:
        href, text_parts = self._anchors.pop()
        if not href:
            return
        absolute_url, _fragment = urldefrag(urljoin(self._base_url, href.strip()))
        parsed = urlsplit(absolute_url)
        if (
            parsed.scheme not in {"http", "https"}
            or not parsed.netloc
            or absolute_url in self._seen
        ):
            return
        self._seen.add(absolute_url)
        label = re.sub(r"\s+", " ", " ".join(text_parts)).strip() or None
        self._links.append(ParsedLink(url=absolute_url, label=label))


def _extract_links(content: str, base_url: str) -> tuple[ParsedLink, ...]:
    parser = _AnchorParser(base_url)
    parser.feed(content)
    parser.close()
    return parser.finish()


class HtmlFormatParser(FormatParser):
    config = FormatParserConfig(
        name="html",
        label="HTML",
        content_types=(TEXT_HTML, APPLICATION_XHTML_XML),
        output_format="markdown",
    )

    def parse(self, content: str, url: str = "") -> ParsedDocument:
        # Imported lazily: trafilatura is heavy and discovery imports this
        # module at process start.
        import trafilatura

        text = (
            trafilatura.extract(
                content,
                url=url,
                favor_precision=True,
                include_links=True,
                include_images=False,
                include_comments=False,
                output_format="markdown",
            )
            or ""
        )
        return ParsedDocument(
            text=text,
            output_format=self.config.output_format,
            parser_name=self.config.name,
            links=_extract_links(content, url),
        )

from backend.plugins.parse_source.formats.html import HtmlFormatParser
from backend.plugins.structured_data import ParsedDocument


def test_nested_card_link_survives_readable_text_cleanup() -> None:
    html = """
    <html>
      <body>
        <main>
          <section>
            <h1>Open positions</h1>
            <a href="/careers/role-one-123">
              <div><p>Role One</p><p>London</p></div>
              <div>Read more</div>
            </a>
          </section>
        </main>
      </body>
    </html>
    """

    parsed = HtmlFormatParser().parse(html, "https://vercel.com/careers")

    assert isinstance(parsed, ParsedDocument)
    assert parsed.parser_name == "html"
    assert parsed.output_format == "markdown"
    assert "[Read more]" not in parsed.text
    assert parsed.links[0].url == "https://vercel.com/careers/role-one-123"
    assert parsed.links[0].label == "Role One London Read more"


def test_html_links_are_deduped_and_non_http_schemes_are_ignored() -> None:
    html = """
    <main>
      <a href="/docs#intro">Docs</a>
      <a href="https://vercel.com/docs">Duplicate</a>
      <a href="mailto:jobs@vercel.com">Email</a>
      <a href="javascript:void(0)">No-op</a>
    </main>
    """

    parsed = HtmlFormatParser().parse(html, "https://vercel.com/careers")

    assert [link.url for link in parsed.links] == ["https://vercel.com/docs"]

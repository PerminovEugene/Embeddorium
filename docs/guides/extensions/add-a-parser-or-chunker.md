# Add a parser or chunker

Chunkers are the most complete extension example because the pipeline form
exposes them as a user-selectable list. Parsers use the same discovery, but their
strategy choice is currently fixed by content type in the frontend.

Read [Create a plugin](create-a-plugin.md) for the shared workflow first.

## Add a chunker

Create `backend/plugins/chunkers/double_newline.py`:

```python
from backend.plugins._fields import FieldSpec
from backend.plugins.chunkers.base import Chunk, Chunker, ChunkerConfig, ChunkInput


class DoubleNewlineChunker(Chunker):
    config = ChunkerConfig(
        name="double_newline",
        label="Double newline",
        description="Splits text at blank lines.",
        fields=[
            FieldSpec(key="min_chars", label="Minimum characters", type="number", default=200, min=1)
        ],
    )

    def chunk(self, ctx: ChunkInput) -> list[Chunk]:
        if not ctx.text.strip():
            return []
        minimum = int(self._get("min_chars"))
        output: list[Chunk] = []
        buffer = ""
        for paragraph in ctx.text.split("\n\n"):
            buffer = f"{buffer}\n\n{paragraph}" if buffer else paragraph
            if len(buffer) >= minimum:
                output.append(Chunk(text=buffer))
                buffer = ""
        if buffer:
            output.append(Chunk(text=buffer))
        return output
```

The `FieldSpec.key` is stored verbatim under
`actor_configs.chunk_document.settings`; use snake_case and read the resolved
value through `self._get`.

## Restart and verify

Restart `server` and `worker-chunk-document`, then:

```sh
curl -sS http://localhost:8000/chunkers
.venv/bin/python -m pytest backend/tests/plugins/chunkers -q
```

Add a focused test that instantiates the class and calls
`chunk(ChunkInput(...))`. No database or broker is required.

## Chunker rules

- Return `[]` for empty input.
- Do not persist data, publish messages, or extract links; the actor owns those
  operations.
- Custom chunk metadata cannot use the reserved keys `chunk_id`, `document_id`,
  `dataset_id`, `pipeline_run_id`, or `embedding_model`.

## Parsers

Parsers live under `backend/plugins` alongside the other actor strategies and
declare the same config and `FieldSpec` metadata. A structured parser may return
text, custom metadata, an intermediate JSON artifact, and an output format, all
of which reach the chunker through `ChunkInput`. Because the frontend selects a
parser by content type, a new parser is discovered by the backend but selecting
it from the UI requires a frontend change. See
[Plugin API](../../reference/plugin-api.md) for the field and size-limit
contract.

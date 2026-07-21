import React from "react";
import { DatasetDocument } from "../../api/datasetDocuments";
import Card from "../common/Card";

interface Props {
  documents: DatasetDocument[];
  total: number;
  filter: string;
  onFilterChange: (value: string) => void;
  selectedDocumentId: string | null;
  onSelect: (documentId: string) => void;
  // Documents that already carry a judgment for the selected query.
  judgedDocumentIds: Set<string>;
}

// Middle section: the prepared Dataset's canonical parsed documents.
//
// Server-side filtering (not a client-side filter over a page) is what makes
// this usable against a corpus of thousands of files — the user searches the
// whole corpus, not just whichever page happens to be loaded.
const DocumentPane: React.FC<Props> = ({
  documents,
  total,
  filter,
  onFilterChange,
  selectedDocumentId,
  onSelect,
  judgedDocumentIds,
}) => (
  <Card title="Dataset documents">
    <div className="flex flex-wrap items-center gap-3">
      <input
        value={filter}
        onChange={(e) => onFilterChange(e.target.value)}
        placeholder="Filter by source name or URL…"
        className="min-w-0 flex-1 rounded-lg border border-emd-border/25 bg-white px-3 py-2 text-sm text-emd-text outline-none focus:border-emd-primary"
      />
      <p className="shrink-0 text-xs text-emd-placeholder">
        {documents.length} shown of {total}
      </p>
    </div>

    {documents.length === 0 ? (
      <p className="mt-4 text-sm text-emd-placeholder">No documents match.</p>
    ) : (
      <ul className="mt-4 grid max-h-[40vh] grid-cols-1 gap-3 overflow-auto sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
        {documents.map((document) => {
          const selected = document.id === selectedDocumentId;
          return (
            <li key={document.id} className="min-w-0">
              <button
                type="button"
                onClick={() => onSelect(document.id)}
                className={`w-full cursor-pointer rounded-xl border px-4 py-3 text-left transition-colors ${
                  selected
                    ? "border-emd-primary/60 bg-emd-primary/10 text-emd-text"
                    : "border-emd-border/25 text-emd-text/80 hover:border-emd-primary/40"
                }`}
              >
                <span className="flex items-center gap-2">
                  {judgedDocumentIds.has(document.id) && (
                    <span
                      title="This document has marked passages for the selected query"
                      className="h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-600"
                    />
                  )}
                  <span className="truncate text-sm" title={document.sourceUrl}>
                    {document.sourceUrl}
                  </span>
                </span>
                <span className="mt-0.5 block text-xs text-emd-placeholder/80">
                  {document.length.toLocaleString()} chars
                  {document.parserName ? ` · ${document.parserName}` : ""}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    )}
  </Card>
);

export default DocumentPane;

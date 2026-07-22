import React from "react";
import { useFormContext } from "./FormContext";
import AddButton from "./AddButton";
import RemoveButton from "./RemoveButton";
import { useSearchQueries } from "../hooks/useSearchQueries";
import { Checkbox, Select, TextInput } from "./ui";

interface InputsSectionProps {
  type: "source" | "candidate";
  // When true (DB-search mode), each query row can bind to an existing saved
  // Search Query or be saved as a new one. Hidden otherwise.
  savedQueries?: boolean;
  validationError?: string;
}

const InputsSection: React.FC<InputsSectionProps> = ({
  type,
  savedQueries = false,
}) => {
  const {
    state,
    addInput,
    removeInput,
    updateInput,
    selectSavedQuery,
    setInputSaveQuery,
    setInputQueryLabel,
  } = useFormContext();
  const rows = state[`${type}Inputs`];
  // Only fetch the saved-query library when a picker will actually be shown.
  const { queries } = useSearchQueries(savedQueries);

  // One consistent noun per side: "Query" for what you search with,
  // "Candidate" for what it is compared against.
  const noun = type === "source" ? "Query" : "Candidate";

  const options = [
    { value: "", label: "New query…" },
    ...queries.map((q) => ({ value: q.id, label: q.label ?? q.text })),
  ];

  return (
    <div>
      <hr className="border-t border-line my-6" />

      {rows.map((row, index) => (
        <div key={row.id} className="mb-6">
          <div className="flex items-center gap-2 mb-2">
            <p className="text-sm font-semibold text-ink m-0">
              {noun} {index}
            </p>
          </div>

          {savedQueries && (
            <div className="mb-2 flex flex-wrap items-center gap-2">
              <span className="text-xs text-ink-muted">Use saved query</span>
              <Select
                className="max-w-xs"
                options={options}
                value={row.queryId ?? ""}
                onChange={(e) => {
                  const q = queries.find((x) => x.id === e.target.value);
                  if (q)
                    selectSavedQuery(type, row.id, { id: q.id, text: q.text });
                  // "New query…" unbinds while keeping whatever text is there.
                  else updateInput(type, row.id, row.text);
                }}
              />
            </div>
          )}

          <div className="flex flex-row items-start gap-2">
            <textarea
              id={`input-${row.id}`}
              rows={2}
              value={row.text}
              onChange={(e) => updateInput(type, row.id, e.target.value)}
              placeholder={`Enter ${noun.toLowerCase()}...`}
              className="flex-1 p-2 rounded-md border border-line bg-surface-input text-ink placeholder-ink-muted focus:outline-none focus:ring-2 focus:ring-accent min-h-[3rem]"
            />
            {rows.length > 1 && (
              <RemoveButton
                onClick={() => removeInput(type, row.id)}
                text="Remove"
              />
            )}
          </div>

          {/* New (unbound) query: offer to save it as a reusable Search Query. */}
          {savedQueries && !row.queryId && row.text.trim() !== "" && (
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <Checkbox
                label="Save as a reusable query"
                checked={row.saveQuery ?? false}
                onChange={(e) => setInputSaveQuery(type, row.id, e.target.checked)}
              />
              {row.saveQuery && (
                <TextInput
                  className="max-w-xs"
                  placeholder="Optional label"
                  value={row.queryLabel ?? ""}
                  onChange={(e) =>
                    setInputQueryLabel(type, row.id, e.target.value)
                  }
                />
              )}
            </div>
          )}

          {savedQueries && row.queryId && (
            <p className="mt-1 text-xs text-ink-muted">
              Linked to a saved query — editing the text makes it a new query.
            </p>
          )}
        </div>
      ))}

      <div className="mt-4">
        <AddButton onClick={() => addInput(type)} text={`+ Add ${noun}`} />
      </div>
    </div>
  );
};

export default InputsSection;

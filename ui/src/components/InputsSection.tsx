import React from "react";
import { Plus, Trash2 } from "lucide-react";
import { runIsSaved, useFormContext } from "./FormContext";
import { useSearchQueries } from "../hooks/useSearchQueries";
import { useSearchQueryLibrary } from "./SearchQueryLibrary";
import {
  describeToken,
  malformedPlaceholders,
  placeholderIndices,
  substituteVariables,
  templateArity,
} from "../utils/helpers";
import { Button, Field, IconButton, Select, Textarea, TextInput } from "./ui";
import type { VariableGroup } from "./types";

interface InputsSectionProps {
  type: "source" | "candidate";
  // When true, each query row can bind to an existing saved Search Query or be
  // saved as a new one. Set for the query side in both source modes; candidates
  // are not queries, so they never get the picker.
  savedQueries?: boolean;
  validationError?: string;
}

/**
 * Shows what a template will actually run as, once per variable group.
 *
 * Substitution happens server-side, so without this the user writes
 * "1 {{0}} {{1}}" and gets no feedback until results come back under a text they
 * never saw. The preview also catches the two mistakes the server rejects — a
 * placeholder no group fills, and a group too short for the template — before
 * the search is launched.
 */
const TemplatePreview: React.FC<{ text: string; groups: VariableGroup[] }> = ({
  text,
  groups,
}) => {
  const indices = placeholderIndices(text);
  const arity = templateArity(text);
  const malformed = malformedPlaceholders(text);

  // Reported whether or not variable groups exist: a token that looks like a
  // placeholder but is not one is a defect in the query itself, and staying
  // silent about it is what makes it so hard to spot.
  const malformedWarning = malformed.length > 0 && (
    <p className="text-xs text-danger">
      Not a placeholder:{" "}
      {malformed.map((token, i) => (
        <span key={i}>
          {i > 0 && ", "}
          <code>{describeToken(token)}</code>
        </span>
      ))}{" "}
      — use {`{{0}}`}, {`{{1}}`} … with plain digits. This text is searched
      literally.
    </p>
  );

  if (groups.length === 0) return malformedWarning || null;

  // Variable groups with nothing to substitute into: every group renders the
  // same string, so the query would run N identical times.
  if (indices.length === 0) {
    return (
      <div className="flex flex-col gap-1">
        {malformedWarning}
        <p className="text-xs text-warn">
          No placeholders — this runs {groups.length} identical time
          {groups.length === 1 ? "" : "s"}. Add {`{{0}}`} to vary it per group.
        </p>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-1">
      {malformedWarning}
      <span className="text-xs text-ink-muted">
        Runs as {groups.length} search{groups.length === 1 ? "" : "es"}
      </span>
      <ul className="flex flex-col gap-0.5">
        {groups.map((group, index) => {
          const short = group.variables.length < arity;
          return (
            <li
              key={group.id}
              className="flex items-baseline gap-1.5 text-xs"
            >
              <span className="w-12 shrink-0 text-right text-ink-muted">
                Group {index + 1}
              </span>
              {short ? (
                <span className="text-danger">
                  needs {arity} value{arity === 1 ? "" : "s"}, has{" "}
                  {group.variables.length}
                </span>
              ) : (
                <span className="min-w-0 truncate font-mono text-ink">
                  {substituteVariables(text, group.variables)}
                </span>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
};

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
    setInputQueryLabel,
  } = useFormContext();
  const rows = state[`${type}Inputs`];
  const groups = state[`${type}VariableGroups`];
  // Saving a new query is not its own decision any more: it rides along with
  // saving the run, so the label field only appears when the run is kept.
  const willSave = runIsSaved(state);
  // Prefer the page-level library: it is refreshed when the reader returns to
  // the Search tab, so a query saved in the Queries tab shows up here. The own
  // fetch is the fallback for rendering outside the Search page, and only runs
  // when a picker will actually be shown.
  const library = useSearchQueryLibrary();
  const own = useSearchQueries(savedQueries && !library);
  const queries = library?.queries ?? own.queries;

  // One consistent noun per side: "Query" for what you search with,
  // "Candidate" for what it is compared against.
  const noun = type === "source" ? "Query" : "Candidate";

  const options = [
    { value: "", label: "New query…" },
    ...queries.map((q) => ({ value: q.id, label: q.label ?? q.text })),
  ];

  return (
    <div className="flex flex-col gap-2">
      {rows.map((row, index) => {
        const indices = placeholderIndices(row.text);
        return (
          <div
            key={row.id}
            className="rounded-sm border border-line bg-surface-raised"
          >
            <div className="flex items-center justify-between gap-2 border-b border-line px-2 py-1.5">
              <div className="flex min-w-0 items-center gap-1.5">
                <span className="text-xs font-semibold text-ink-dim">
                  {noun} {index + 1}
                </span>
                {/* Which positions this template consumes, so the link to the
                    variable groups is legible at a glance. The "uses" label is
                    load-bearing: without it the row number and the placeholder
                    positions are two bare numbers side by side, and "Query 1
                    {{1}}" reads as one off-by-one rather than a 1-based row
                    label next to 0-based positions. */}
                {indices.length > 0 && (
                  <span className="text-xs text-ink-muted">uses</span>
                )}
                {indices.map((i) => (
                  <code
                    key={i}
                    className="text-xs text-accent"
                    title={`Filled by value ${i} of each group`}
                  >
                    {`{{${i}}}`}
                  </code>
                ))}
              </div>
              {rows.length > 1 && (
                <IconButton
                  label={`Remove ${noun.toLowerCase()} ${index + 1}`}
                  variant="danger"
                  size="sm"
                  icon={<Trash2 size={12} />}
                  onClick={() => removeInput(type, row.id)}
                />
              )}
            </div>

            <div className="flex flex-col gap-2 p-2">
              {savedQueries && (
                <Field label="Saved query" htmlFor={`saved-${row.id}`}>
                  <Select
                    id={`saved-${row.id}`}
                    options={options}
                    value={row.queryId ?? ""}
                    onChange={(e) => {
                      const q = queries.find((x) => x.id === e.target.value);
                      if (q)
                        selectSavedQuery(type, row.id, {
                          id: q.id,
                          text: q.text,
                        });
                      // "New query…" unbinds while keeping whatever text is there.
                      else updateInput(type, row.id, row.text);
                    }}
                  />
                </Field>
              )}

              <Field
                label={`${noun} text`}
                htmlFor={`input-${row.id}`}
                description={
                  savedQueries && row.queryId
                    ? "Linked to a saved query — editing the text makes it a new query."
                    : undefined
                }
              >
                <Textarea
                  id={`input-${row.id}`}
                  rows={2}
                  value={row.text}
                  onChange={(e) => updateInput(type, row.id, e.target.value)}
                  placeholder={`Enter a ${noun.toLowerCase()}, e.g. “1 {{0}} {{1}}”`}
                />
              </Field>

              <TemplatePreview text={row.text} groups={groups} />

              {/* A new (unbound) query joins the library along with the run
                  that used it, so there is nothing to opt into here — only an
                  optional label to find it under later. Hidden when the run is
                  not being saved, since then nothing is written at all. */}
              {savedQueries &&
                willSave &&
                !row.queryId &&
                row.text.trim() !== "" && (
                  <Field
                    label="Label"
                    htmlFor={`query-label-${row.id}`}
                    description="Optional. Saved to your query library with this run; unlabelled, it is listed by its text."
                  >
                    <TextInput
                      id={`query-label-${row.id}`}
                      className="max-w-xs"
                      placeholder="e.g. “pricing questions”"
                      value={row.queryLabel ?? ""}
                      onChange={(e) =>
                        setInputQueryLabel(type, row.id, e.target.value)
                      }
                    />
                  </Field>
                )}
            </div>
          </div>
        );
      })}

      <div>
        <Button
          size="sm"
          icon={<Plus size={12} />}
          onClick={() => addInput(type)}
        >
          Add {noun.toLowerCase()}
        </Button>
      </div>
    </div>
  );
};

export default InputsSection;

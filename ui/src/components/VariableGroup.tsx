import React, { useState } from "react";
import { useFormContext } from "./FormContext";
import AddButton from "./AddButton";
import RemoveButton from "./RemoveButton";

interface VariableGroupProps {
  groupId: string;
  type: "source" | "candidate";
  groupIndex: number;
  // Persist this group's current values under the given name. Absent = the
  // group cannot be saved (no library available).
  onSave?: (name: string) => Promise<void> | void;
}

const VariableGroup: React.FC<VariableGroupProps> = ({
  groupId,
  type,
  groupIndex,
  onSave,
}) => {
  const { state, addVariable, removeVariable, updateVariable } =
    useFormContext();
  const group = state[`${type}VariableGroups`].find((g) => g.id === groupId);
  // null = not saving; a string = the name being typed in the inline form.
  const [name, setName] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  if (!group) return null;

  const handleSave = async () => {
    if (name === null || !name.trim() || !onSave) return;
    setSaving(true);
    try {
      await onSave(name.trim());
      setName(null);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="mb-3 p-3 border border-line rounded-md bg-surface-panel shadow-sm">
      <div className="mb-3 flex items-center justify-between gap-2">
        <span className="text-sm font-semibold text-ink">
          Variable Group {groupIndex}
        </span>

        {onSave &&
          (name !== null ? (
            <span className="flex items-center gap-1.5">
              <input
                type="text"
                autoFocus
                value={name}
                onChange={(e) => setName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") handleSave();
                  if (e.key === "Escape") setName(null);
                }}
                placeholder="Group name"
                className="w-40 p-1.5 rounded-md border border-line bg-surface-input text-sm text-ink placeholder-ink-muted focus:outline-none focus:ring-2 focus:ring-accent"
              />
              <button
                type="button"
                onClick={handleSave}
                disabled={saving || !name.trim()}
                className="cursor-pointer rounded-md border border-accent/40 bg-accent/15 px-2 py-1 text-xs font-semibold text-accent hover:bg-accent/25 disabled:opacity-50"
              >
                {saving ? "…" : "Save"}
              </button>
              <button
                type="button"
                onClick={() => setName(null)}
                className="cursor-pointer rounded-md border border-line px-2 py-1 text-xs text-ink-muted hover:text-ink"
              >
                Cancel
              </button>
            </span>
          ) : (
            <button
              type="button"
              onClick={() => setName("")}
              className="cursor-pointer rounded-md border border-line px-2 py-1 text-xs text-ink-dim hover:text-accent"
            >
              Save group
            </button>
          ))}
      </div>

      {group.variables.map((variable, index) => (
        <div key={variable.id} className="flex items-center gap-2 mb-2">
          <input
            type="text"
            value={variable.input}
            onChange={(e) =>
              updateVariable(type, groupId, variable.id, e.target.value)
            }
            placeholder={`{{${index}}}`}
            className="flex-1 p-2 rounded-md border border-line bg-surface-input text-ink placeholder-ink-muted focus:outline-none focus:ring-2 focus:ring-accent"
          />
          <RemoveButton
            onClick={() => removeVariable(type, groupId, variable.id)}
            text="Remove"
          />
        </div>
      ))}

      <div className="mt-3">
        <AddButton
          onClick={() => addVariable(type, groupId)}
          text="+ Add Variable"
        />
      </div>
    </div>
  );
};

export default VariableGroup;

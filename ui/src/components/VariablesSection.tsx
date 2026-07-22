import React, { useState } from "react";
import VariableGroup from "./VariableGroup";
import { useFormContext } from "./FormContext";
import AddButton from "./AddButton";
import { useVariableGroups } from "../hooks/useVariableGroups";
import { createVariableGroup, deleteVariableGroup } from "../api/variableGroups";

interface VariablesSectionProps {
  type: "source" | "candidate";
  validationError?: string;
}

const VariablesSection: React.FC<VariablesSectionProps> = ({ type }) => {
  const { state, addVariableGroup, loadVariableGroup } = useFormContext();
  const groups = state[`${type}VariableGroups`];
  const { groups: savedGroups, reload } = useVariableGroups();
  const [error, setError] = useState<string | null>(null);

  // Persist a form group's current values under a name, then refresh the list.
  const saveGroup = async (groupId: string, name: string) => {
    const group = groups.find((g) => g.id === groupId);
    const values = group ? group.variables.map((v) => v.input) : [];
    setError(null);
    try {
      await createVariableGroup(name, values);
      reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save group");
    }
  };

  const removeSaved = async (id: string) => {
    setError(null);
    try {
      await deleteVariableGroup(id);
      reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete group");
    }
  };

  return (
    <div>
      {/* Saved-group library: click a chip to load it into a new group; the ×
          deletes the saved group. */}
      {savedGroups.length > 0 && (
        <div className="mb-4 flex flex-wrap items-center gap-2">
          <span className="text-xs text-ink-muted">Saved groups:</span>
          {savedGroups.map((sg) => (
            <span
              key={sg.id}
              className="inline-flex items-center gap-1.5 rounded-md border border-line bg-surface-input px-2 py-1 text-xs"
            >
              <button
                type="button"
                onClick={() => loadVariableGroup(type, sg.values)}
                title={`Load "${sg.name}" (${sg.values.join(", ") || "empty"})`}
                className="cursor-pointer text-ink hover:text-accent"
              >
                {sg.name}
              </button>
              <button
                type="button"
                onClick={() => removeSaved(sg.id)}
                aria-label={`Delete saved group ${sg.name}`}
                className="cursor-pointer leading-none text-ink-muted hover:text-danger"
              >
                ×
              </button>
            </span>
          ))}
        </div>
      )}

      {error && <p className="mb-3 text-sm text-danger">{error}</p>}

      {groups.length > 0 ? (
        groups.map((group, index) => (
          <VariableGroup
            key={group.id}
            groupId={group.id}
            type={type}
            groupIndex={index}
            onSave={(name) => saveGroup(group.id, name)}
          />
        ))
      ) : (
        <p className="text-sm text-ink-muted mb-4">
          No variable groups added yet.
        </p>
      )}

      <div className="mt-4">
        <AddButton
          onClick={() => addVariableGroup(type)}
          text="+ Add Variable Group"
        />
      </div>
    </div>
  );
};

export default VariablesSection;

import React, { useState } from "react";
import { Check, Plus, Trash2, X } from "lucide-react";
import { useFormContext } from "./FormContext";
import { Badge, Button, IconButton, TextInput } from "./ui";

interface VariableGroupProps {
  groupId: string;
  type: "source" | "candidate";
  // 1-based position shown to the user.
  groupNumber: number;
  // Name of the library group this was loaded from and still matches, if any.
  savedName?: string | null;
  // Persist this group's current values under the given name. Absent = the
  // group cannot be saved (no library available).
  onSave?: (name: string) => Promise<void> | void;
}

/**
 * One set of positional values.
 *
 * Each row is labelled with the placeholder it fills ({{0}}, {{1}}, …) rather
 * than just being an unlabelled text box in a list: the binding is positional,
 * so the position is the only thing that gives a value meaning, and it has to
 * be visible while editing.
 */
const VariableGroup: React.FC<VariableGroupProps> = ({
  groupId,
  type,
  groupNumber,
  savedName,
  onSave,
}) => {
  const {
    state,
    addVariable,
    removeVariable,
    updateVariable,
    removeVariableGroup,
  } = useFormContext();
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
    <div className="rounded-sm border border-line bg-surface-raised">
      <div className="flex items-center justify-between gap-2 border-b border-line px-2 py-1.5">
        <div className="flex min-w-0 items-center gap-1.5">
          <span className="text-[11px] font-semibold text-ink-dim">
            Group {groupNumber}
          </span>
          {/* Only shown while the values still match the library group, so the
              badge never claims a link that editing has already broken. */}
          {savedName && (
            <Badge tone="neutral" title={`Loaded from “${savedName}”`}>
              {savedName}
            </Badge>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {onSave &&
            (name !== null ? (
              <>
                <TextInput
                  autoFocus
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") handleSave();
                    if (e.key === "Escape") setName(null);
                  }}
                  placeholder="Group name"
                  className="h-6 w-36"
                  aria-label="Name for the saved group"
                />
                <IconButton
                  label="Save group to library"
                  variant="primary"
                  size="sm"
                  icon={<Check size={12} />}
                  disabled={saving || !name.trim()}
                  onClick={handleSave}
                />
                <IconButton
                  label="Cancel saving"
                  size="sm"
                  icon={<X size={12} />}
                  onClick={() => setName(null)}
                />
              </>
            ) : (
              <Button size="sm" onClick={() => setName("")}>
                Save
              </Button>
            ))}
          <IconButton
            label={`Remove group ${groupNumber}`}
            variant="danger"
            size="sm"
            icon={<Trash2 size={12} />}
            onClick={() => removeVariableGroup(type, groupId)}
          />
        </div>
      </div>

      <div className="flex flex-col gap-1.5 p-2">
        {group.variables.map((variable, index) => (
          <div key={variable.id} className="flex items-center gap-1.5">
            <code
              className="w-12 shrink-0 text-center text-[11px] text-ink-muted"
              title={`Fills {{${index}}} in every query`}
            >
              {`{{${index}}}`}
            </code>
            <TextInput
              value={variable.input}
              onChange={(e) =>
                updateVariable(type, groupId, variable.id, e.target.value)
              }
              placeholder="Value"
              aria-label={`Value for placeholder ${index}`}
            />
            <IconButton
              label={`Remove value ${index}`}
              variant="ghost"
              size="sm"
              icon={<Trash2 size={12} />}
              onClick={() => removeVariable(type, groupId, variable.id)}
            />
          </div>
        ))}

        <div>
          <Button
            size="sm"
            icon={<Plus size={12} />}
            onClick={() => addVariable(type, groupId)}
          >
            Add value
          </Button>
        </div>
      </div>
    </div>
  );
};

export default VariableGroup;

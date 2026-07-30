import React from "react";
import { Plus, Trash2 } from "lucide-react";
import { runIsSaved, useFormContext } from "./FormContext";
import { Badge, Button, IconButton, TextInput } from "./ui";

interface VariableGroupProps {
  groupId: string;
  type: "source" | "candidate";
  // 1-based position shown to the user.
  groupNumber: number;
  // Name of the library group this was loaded from and still matches, if any.
  savedName?: string | null;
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
}) => {
  const {
    state,
    addVariable,
    removeVariable,
    updateVariable,
    removeVariableGroup,
    setVariableGroupName,
  } = useFormContext();
  const group = state[`${type}VariableGroups`].find((g) => g.id === groupId);
  const willSave = runIsSaved(state);

  if (!group) return null;

  // A group that is not already in the library joins it when the run is saved,
  // so there is no "Save" action here — only the optional name it will be
  // listed under. Without one it is named after its values server-side.
  const nameable = willSave && !group.savedGroupId;

  return (
    <div className="rounded-sm border border-line bg-surface-raised">
      <div className="flex items-center justify-between gap-2 border-b border-line px-2 py-1.5">
        <div className="flex min-w-0 items-center gap-1.5">
          <span className="text-xs font-semibold text-ink-dim">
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
          {nameable && (
            <TextInput
              value={group.name ?? ""}
              onChange={(e) =>
                setVariableGroupName(type, groupId, e.target.value)
              }
              placeholder="Optional name"
              className="h-6 w-36"
              aria-label={`Name for group ${groupNumber} in the library`}
              title="Saved to your variable-group library with this run. Without a name it is listed by its values."
            />
          )}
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
              className="w-12 shrink-0 text-center text-xs text-ink-muted"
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

import React from "react";
import { ChevronDown, Library, Plus } from "lucide-react";
import VariableGroup from "./VariableGroup";
import { useFormContext } from "./FormContext";
import { useVariableGroupLibrary } from "./VariableGroupLibrary";
import { Button, DropdownMenu } from "./ui";
import type { MenuItem } from "./ui";

interface VariablesSectionProps {
  type: "source" | "candidate";
  validationError?: string;
}

/**
 * The variable groups a query template is expanded with.
 *
 * Each group is one set of positional values; every query runs once per group,
 * so N templates and M groups produce N×M searches. The library is offered as a
 * picker rather than listed inline: a search uses a couple of groups, so
 * spelling out every saved one above the form buried the groups actually in play
 * as soon as the library grew. Curating the library itself lives on the
 * Variables tab.
 *
 * Nothing here saves a group on its own: a group the search actually used joins
 * the library when the run is saved, so the only choice left in the form is the
 * optional name to list it under.
 */
const VariablesSection: React.FC<VariablesSectionProps> = ({ type }) => {
  const { state, addVariableGroup, loadVariableGroup } = useFormContext();
  const groups = state[`${type}VariableGroups`];
  const { groups: savedGroups } = useVariableGroupLibrary();

  const savedNameFor = (savedGroupId?: string | null) =>
    savedGroupId
      ? (savedGroups.find((sg) => sg.id === savedGroupId)?.name ?? null)
      : null;

  const libraryItems: MenuItem[] = savedGroups.map((sg) => ({
    id: sg.id,
    label: (
      <span className="flex min-w-0 items-center gap-1.5">
        <span className="min-w-0 truncate">{sg.name}</span>
        <span className="tabular-nums text-ink-muted">{sg.values.length}</span>
      </span>
    ),
    onSelect: () => loadVariableGroup(type, sg),
  }));

  // "Add group" starts an empty group; the library picker appends a saved one.
  // Both are shown in the same place whether or not the form has groups yet.
  const actions = (
    <div className="flex flex-wrap items-center gap-1.5">
      <Button
        size="sm"
        icon={<Plus size={12} />}
        onClick={() => addVariableGroup(type)}
      >
        Add group
      </Button>
      {libraryItems.length > 0 && (
        <DropdownMenu
          align="left"
          items={libraryItems}
          trigger={(triggerProps) => (
            <Button {...triggerProps} size="sm" icon={<Library size={12} />}>
              From library
              <ChevronDown size={12} />
            </Button>
          )}
        />
      )}
    </div>
  );

  return (
    <div className="flex flex-col gap-2">
      {groups.length === 0 ? (
        // Deliberately a single line, not a full EmptyState block: variable
        // groups are optional, and an empty optional feature must not outweigh
        // the query box it supports.
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs text-ink-muted">
            No groups — queries run exactly as written.
          </span>
          {actions}
        </div>
      ) : (
        <>
          <div className="flex flex-col gap-2">
            {groups.map((group, index) => (
              <VariableGroup
                key={group.id}
                groupId={group.id}
                type={type}
                groupNumber={index + 1}
                savedName={savedNameFor(group.savedGroupId)}
              />
            ))}
          </div>
          {actions}
        </>
      )}
    </div>
  );
};

export default VariablesSection;

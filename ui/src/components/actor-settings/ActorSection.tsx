import React from "react";
import { Provider } from "../providers/types";
import SettingControl from "./SettingControl";
import { ActorDef, SettingField, SettingValue } from "./types";

interface ActorSectionProps {
  actor: ActorDef;
  // Available providers — passed through to SettingControl for "provider" fields.
  providers?: Provider[];
  // When true the settings are shown read-only.
  disabled?: boolean;
  getSetting: (field: SettingField) => SettingValue;
  setSetting: (field: SettingField, value: SettingValue) => void;
}

// A single actor's collapsible config block.
const ActorSection: React.FC<ActorSectionProps> = ({
  actor,
  providers = [],
  disabled = false,
  getSetting,
  setSetting,
}) => {
  // Build a snapshot of current values for all fields so hidden predicates can
  // inspect sibling field values (e.g. hide chunkSize when strategy=section).
  const currentValues: Record<string, SettingValue> = Object.fromEntries(
    actor.settings.map((f) => [f.key, getSetting(f)])
  );

  return (
    <details
      open
      className="rounded-md border border-emd-border bg-white px-4 py-3"
    >
      <summary className="cursor-pointer font-mono text-sm font-semibold text-emd-primary">
        {actor.name}
      </summary>
      <p className="text-xs text-emd-placeholder mt-1 mb-3">
        {actor.description}
      </p>
      {actor.note && (
        <p className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded px-2 py-1 mb-3">
          {actor.note}
        </p>
      )}
      <div className="flex flex-col gap-3">
        {actor.settings.length === 0 && (
          <p className="text-xs text-emd-placeholder">
            No configurable settings.
          </p>
        )}
        {actor.settings
          .filter((field) => !field.hidden?.(currentValues))
          .map((field) => (
            <SettingControl
              key={field.key}
              field={field}
              value={getSetting(field)}
              providers={providers}
              disabled={disabled}
              onChange={(value) => setSetting(field, value)}
            />
          ))}
      </div>
    </details>
  );
};

export default ActorSection;

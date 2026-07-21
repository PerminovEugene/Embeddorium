import React from "react";
import Field from "../common/Field";
import TextInput from "../common/TextInput";
import Select from "../common/Select";
import Checkbox from "../common/Checkbox";
import { Provider } from "../providers/types";
import { SettingField, SettingValue } from "./types";

// Build SelectOption[] for the provider picker from the live provider list.
// Only embedding providers are ever selected in an actor's settings.
export function providerOptions(providers: Provider[]) {
  return providers
    .filter((p) => p.modelType === "embedding")
    .map((p) => ({
      value: p.id,
      label: `${p.name} (${p.providerType})`,
    }));
}

interface SettingControlProps {
  field: SettingField;
  value: SettingValue;
  // Providers list, needed to build options for "provider" type fields.
  providers?: Provider[];
  // When true the control is shown read-only.
  disabled?: boolean;
  onChange: (value: SettingValue) => void;
}

// Renders the right control for a single setting field.
const SettingControl: React.FC<SettingControlProps> = ({
  field,
  value,
  providers = [],
  disabled = false,
  onChange,
}) => {
  const id = `setting-${field.key}`;

  if (field.type === "checkbox") {
    return (
      <div className="flex flex-col gap-1">
        <Checkbox
          label={field.label}
          checked={Boolean(value)}
          disabled={disabled}
          onChange={(e) => onChange(e.target.checked)}
        />
        {field.description && (
          <span className="text-xs text-emd-placeholder">
            {field.description}
          </span>
        )}
      </div>
    );
  }

  if (field.type === "provider") {
    // Options are resolved at render time from the live providers list.
    const opts = providerOptions(providers);
    return (
      <Field label={field.label} htmlFor={id} description={field.description}>
        <Select
          id={id}
          options={
            opts.length > 0
              ? // Lead with an explicit empty placeholder so the default ""
                // value renders as "unselected" instead of silently showing
                // (but not selecting) the first provider.
                [{ value: "", label: "Select an embedding provider…" }, ...opts]
              : [
                  {
                    value: "",
                    label: "No embedding providers yet — create one first.",
                  },
                ]
          }
          value={String(value)}
          disabled={disabled}
          onChange={(e) => onChange(e.target.value)}
        />
      </Field>
    );
  }

  if (field.type === "select") {
    return (
      <Field label={field.label} htmlFor={id} description={field.description}>
        <Select
          id={id}
          options={field.options}
          value={String(value)}
          disabled={disabled}
          onChange={(e) => onChange(e.target.value)}
        />
      </Field>
    );
  }

  if (field.type === "number") {
    return (
      <Field label={field.label} htmlFor={id} description={field.description}>
        <TextInput
          id={id}
          type="number"
          min={field.min}
          value={Number(value)}
          disabled={disabled}
          onChange={(e) => onChange(e.target.valueAsNumber)}
        />
      </Field>
    );
  }

  return (
    <Field label={field.label} htmlFor={id} description={field.description}>
      <TextInput
        id={id}
        placeholder={field.placeholder}
        value={String(value)}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
      />
    </Field>
  );
};

export default SettingControl;

import React from "react";
import { Checkbox, Field, Select, TextInput } from "../ui";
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

/*
 * A control is only as wide as the value it holds.
 *
 * Settings render inside a full-width panel, so without these caps a numeric
 * timeout gets the same 1200px input as a comma-separated content-type list,
 * which makes every field look equally significant and none of them readable.
 *
 * Where the cap goes differs by control. A `Select` positions its chevron
 * against a wrapper element, so narrowing the `<select>` alone would leave the
 * chevron stranded at the far edge — that cap belongs on the Field. Inputs are
 * capped on the control itself, so a 112px number field keeps a full-width
 * label instead of wrapping "Read timeout (seconds)" onto three lines.
 */
const SELECT_WIDTH = "max-w-md";
const NUMBER_WIDTH = "max-w-28";
const TEXT_WIDTH = "max-w-2xl";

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
          <span className="text-xs text-ink-muted">{field.description}</span>
        )}
      </div>
    );
  }

  if (field.type === "provider") {
    // Options are resolved at render time from the live providers list.
    const opts = providerOptions(providers);
    return (
      <Field
        label={field.label}
        htmlFor={id}
        description={field.description}
        className={SELECT_WIDTH}
      >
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
      <Field
        label={field.label}
        htmlFor={id}
        description={field.description}
        className={SELECT_WIDTH}
      >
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
          className={NUMBER_WIDTH}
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
        className={TEXT_WIDTH}
        placeholder={field.placeholder}
        value={String(value)}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
      />
    </Field>
  );
};

export default SettingControl;

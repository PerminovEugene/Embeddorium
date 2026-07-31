// Shared vocabulary for rendering an actor's settings form.
//
// Two workflows configure actors, and both render the same controls from the
// same backend-declared field descriptors:
//
// * Dataset preparation — validate/fetch/parse/filter/discovered-links,
//   persisted on `datasets.prep_config`.
// * Pipeline indexing — chunk/embed/vector/schedule_embeddings, persisted on a
//   run's `actor_configs`.
//
// Keeping the descriptors here (rather than inside either feature folder) is
// what stops the two forms from drifting apart.

import { SelectOption } from "../common/Select";

// A single setting value. The value space is kept deliberately small.
export type SettingValue = string | number | boolean;

// Per-actor settings, keyed by actor key then by setting key.
export type ActorSettings = Record<string, Record<string, SettingValue>>;

// Descriptor for one setting field. The form renders the right control based on
// `type`. The optional `hidden` predicate receives the current values for ALL
// settings in that actor and returns true when this field should be hidden from
// the form (the value is still submitted as the default).
//
// The "provider" variant is special: its options are not embedded in the
// descriptor but resolved at render time from the providers list passed down
// through the component tree. The stored value is the provider's id string.
//
// The optional `description` is short help text rendered under the control.
export type SettingField =
  | { key: string; label: string; type: "text"; placeholder?: string; default: string; description?: string; hidden?: (settings: Record<string, SettingValue>) => boolean }
  | { key: string; label: string; type: "number"; default: number; min?: number; description?: string; hidden?: (settings: Record<string, SettingValue>) => boolean }
  | { key: string; label: string; type: "checkbox"; default: boolean; description?: string; hidden?: (settings: Record<string, SettingValue>) => boolean }
  | { key: string; label: string; type: "select"; options: SelectOption[]; default: string; description?: string; hidden?: (settings: Record<string, SettingValue>) => boolean }
  | { key: string; label: string; type: "provider"; default: string; description?: string; hidden?: (settings: Record<string, SettingValue>) => boolean };

// One configurable actor: its identity, human-facing copy, and its fields.
// `note` is an optional extra hint shown under the description (used to surface
// the selected chunker's restrictions on the chunk_document actor).
//
// `key` is the backend identifier — the settings block it is stored under, and
// what appears in logs and in /actor-configs — so it is shown verbatim. `name`
// is what the reader sees as the heading: sentence case, no underscores.
export interface ActorDef {
  key: string;
  name: string;
  description: string;
  settings: SettingField[];
  note?: string;
}

// ---- Actor strategy plugins (GET /actor-configs) -----------------------
// Every configurable actor is backed by strategy plugins under
// backend/plugins/<actor>. The server discovers them and exposes, per actor,
// the available strategies plus each strategy's declared settings fields, so
// the forms can render each actor's config dynamically instead of hardcoding it.

// One field a strategy declares. Field `key` values are snake_case and
// round-trip verbatim into the actor's stored settings block.
export interface PluginFieldDef {
  key: string;
  label: string;
  type: "text" | "number" | "checkbox" | "select" | "provider_id";
  default: SettingValue | null;
  min?: number | null;
  max?: number | null;
  options?: { value: string; label: string }[] | null;
  placeholder?: string | null;
  required?: boolean;
}

// One strategy plugin's static, UI-facing metadata.
export interface StrategyConfig {
  name: string;
  label: string;
  description: string;
  // Free-text usage constraints. May be empty.
  restrictions: string;
  fields: PluginFieldDef[];
}

// Every strategy available for one plugin-backed actor.
export interface ActorConfig {
  // Actor key; matches the stored settings snapshot key.
  actor: string;
  strategies: StrategyConfig[];
}

// Lookup of actor key -> its available strategies, built from GET /actor-configs.
export type ActorConfigMap = Record<string, StrategyConfig[]>;

// Map one backend-declared plugin field to the form's SettingField. The field
// `key` is preserved verbatim (snake_case) so the submitted value round-trips
// into the actor's stored settings block. "provider_id" fields render with the
// live provider picker.
export function toSettingField(field: PluginFieldDef): SettingField {
  switch (field.type) {
    case "number":
      return {
        key: field.key,
        label: field.label,
        type: "number",
        default: Number(field.default ?? 0),
        min: field.min ?? undefined,
      };
    case "checkbox":
      return {
        key: field.key,
        label: field.label,
        type: "checkbox",
        default: Boolean(field.default),
      };
    case "select":
      return {
        key: field.key,
        label: field.label,
        type: "select",
        options: (field.options ?? []).map((o) => ({
          value: o.value,
          label: o.label,
        })),
        default: String(field.default ?? ""),
      };
    case "provider_id":
      return {
        key: field.key,
        label: field.label,
        type: "provider",
        default: String(field.default ?? ""),
      };
    default:
      return {
        key: field.key,
        label: field.label,
        type: "text",
        default: String(field.default ?? ""),
        placeholder: field.placeholder ?? undefined,
      };
  }
}

// Resolve one actor's fields from the discovered strategy configs. `strategy`
// names the wanted strategy; the first available one is used as a fallback so
// the form still renders while the list is loading or when an actor exposes a
// single unnamed strategy.
export function strategyFields(
  actorConfigs: ActorConfigMap,
  actorKey: string,
  strategy: string
): SettingField[] {
  const strategies = actorConfigs[actorKey] ?? [];
  const active =
    strategies.find((s) => s.name === strategy) ?? strategies[0];
  return (active?.fields ?? []).map(toSettingField);
}

import React from "react";
import { ChevronRight } from "lucide-react";
import { Provider } from "../providers/types";
import { Badge, cx } from "../ui";
import SettingControl from "./SettingControl";
import { ActorDef, SettingField, SettingValue } from "./types";

interface ActorSectionProps {
  actor: ActorDef;
  // 1-based position in the chain. When set, the actor renders as a numbered
  // stage on the chain rail; omitted, it renders as a standalone block.
  stage?: number;
  // The rail stops at the last stage instead of running on into whitespace.
  isLast?: boolean;
  // Available providers — passed through to SettingControl for "provider" fields.
  providers?: Provider[];
  // When true the settings are shown read-only.
  disabled?: boolean;
  getSetting: (field: SettingField) => SettingValue;
  setSetting: (field: SettingField, value: SettingValue) => void;
}

/**
 * One actor in a chain: what the stage does, and the settings it exposes.
 *
 * The actor's key (`validate_source`) is what the backend stores, logs and
 * serves from /actor-configs, so it stays on screen — but demoted to a mono
 * chip beside a human title, rather than being the heading itself.
 */
const ActorSection: React.FC<ActorSectionProps> = ({
  actor,
  stage,
  isLast = true,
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
  const visible = actor.settings.filter(
    (field) => !field.hidden?.(currentValues)
  );

  // A pass-through stage has nothing to disclose, so it gets no toggle at all
  // rather than one that opens onto "no settings".
  const configurable = visible.length > 0;
  const [open, setOpen] = React.useState(true);
  const expanded = configurable && open;
  const settingsId = `actor-${actor.key}-settings`;

  // The disclosure control sits beside the title rather than flushed to the far
  // edge: this panel is wide enough that a right-aligned chevron ends up a
  // thousand pixels from the thing it opens.
  const heading = (trailing?: React.ReactNode) => (
    <span className="min-w-0 flex-1">
      <span className="flex flex-wrap items-center gap-1.5">
        <span className="type-panel-title text-ink">{actor.name}</span>
        <Badge mono title={`Actor key: ${actor.key}`}>
          {actor.key}
        </Badge>
        {trailing}
      </span>
      <span className="type-meta mt-0.5 block max-w-2xl text-ink-muted">
        {actor.description}
      </span>
    </span>
  );

  return (
    <div className="flex gap-2.5">
      {stage !== undefined && (
        <div className="relative flex w-5 shrink-0 justify-center">
          {/* The rail: from this marker down to the next one. */}
          {!isLast && (
            <span
              aria-hidden
              className="absolute top-5 bottom-0 left-1/2 w-px -translate-x-1/2 bg-line"
            />
          )}
          <span
            aria-hidden
            className={cx(
              "relative flex h-5 w-5 items-center justify-center rounded-sm",
              "border font-mono text-2xs transition-colors duration-150",
              expanded
                ? "border-accent/50 bg-accent/10 text-accent"
                : "border-line bg-surface-raised text-ink-muted"
            )}
          >
            {stage}
          </span>
        </div>
      )}

      <div className={cx("min-w-0 flex-1", !isLast && "pb-4")}>
        {configurable ? (
          <button
            // Never submit: this sits inside forms whose submit action starts a
            // preparation run.
            type="button"
            onClick={() => setOpen((o) => !o)}
            aria-expanded={open}
            aria-controls={settingsId}
            className="group flex w-full cursor-pointer items-start text-left"
          >
            {heading(
              <span className="flex items-center gap-1">
                <ChevronRight
                  size={12}
                  aria-hidden
                  className={cx(
                    "text-ink-muted transition-transform duration-150",
                    "group-hover:text-ink-dim",
                    open && "rotate-90"
                  )}
                />
                {!open && (
                  <span className="type-meta text-ink-muted">
                    {visible.length} setting{visible.length === 1 ? "" : "s"}
                  </span>
                )}
              </span>
            )}
          </button>
        ) : (
          <div className="flex items-start">
            {heading(
              <span className="type-meta text-ink-muted">No settings</span>
            )}
          </div>
        )}

        {actor.note && (
          <p className="type-meta mt-1.5 rounded-sm border border-warn/30 bg-warn/10 px-2 py-1 text-warn">
            {actor.note}
          </p>
        )}

        {expanded && (
          <div
            id={settingsId}
            className="mt-2 flex max-w-3xl flex-col gap-3 rounded-md border border-line bg-surface-input p-3"
          >
            {visible.map((field) => (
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
        )}
      </div>
    </div>
  );
};

export default ActorSection;

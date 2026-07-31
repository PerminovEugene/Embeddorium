import React from "react";
import { Provider } from "../providers/types";
import ActorSection from "./ActorSection";
import { ActorDef, SettingField, SettingValue } from "./types";

interface ActorChainProps {
  // The actors, in execution order.
  actors: ActorDef[];
  // Available providers — passed through for "provider" fields.
  providers?: Provider[];
  // When true the settings are shown read-only.
  disabled?: boolean;
  getSetting: (actorKey: string, field: SettingField) => SettingValue;
  setSetting: (
    actorKey: string,
    field: SettingField,
    value: SettingValue
  ) => void;
}

/**
 * An actor chain, rendered as the sequence it actually is.
 *
 * Order is the load-bearing fact about these forms and the one the old stack of
 * identical boxes threw away: filtering happens after fetching and before
 * parsing, and a target's status in the database is named after whichever stage
 * currently owns it. So the stages are numbered and strung on a rail — and the
 * rail visibly ends where the chain does, which is itself information (a local
 * dataset has no discovered links to schedule, so it is one stage shorter).
 */
const ActorChain: React.FC<ActorChainProps> = ({
  actors,
  providers = [],
  disabled = false,
  getSetting,
  setSetting,
}) => (
  <div className="flex flex-col">
    {actors.map((actor, index) => (
      <ActorSection
        key={actor.key}
        actor={actor}
        stage={index + 1}
        isLast={index === actors.length - 1}
        providers={providers}
        disabled={disabled}
        getSetting={(field) => getSetting(actor.key, field)}
        setSetting={(field, value) => setSetting(actor.key, field, value)}
      />
    ))}
  </div>
);

export default ActorChain;

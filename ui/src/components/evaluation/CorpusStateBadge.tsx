import React from "react";
import { CorpusState } from "../../api/evaluation";
import { Badge, Tone } from "../ui";

// Surfaces whether a set's ground truth still matches the Dataset it was
// annotated against. This is deliberately prominent: a stale set that looked
// healthy would produce confident, wrong benchmark numbers.
//
// `short` is the same meaning at registry-row width. The full label wins
// wherever there is room for it — a row in a 20rem master column has none, and
// a truncated "Dataset changed — rev…" would be worse than a terse one.
const STATES: Record<
  CorpusState,
  { label: string; short: string; tone: Tone; hint: string }
> = {
  current: {
    label: "Ground truth in sync",
    short: "In sync",
    tone: "ok",
    hint: "The dataset text is unchanged since these passages were marked, so the set is safe to run.",
  },
  stale: {
    label: "Dataset changed — review",
    short: "Review",
    tone: "warn",
    hint: "The dataset was prepared again and its text changed, so marked passages may now point at different content. Runs are blocked until reviewed.",
  },
  unknown: {
    label: "Not verified yet",
    short: "Unverified",
    tone: "neutral",
    hint: "No corpus fingerprint pinned yet — prepare the Dataset first.",
  },
};

const CorpusStateBadge: React.FC<{
  state: CorpusState;
  compact?: boolean;
}> = ({ state, compact = false }) => {
  const config = STATES[state] ?? STATES.unknown;
  return (
    <Badge tone={config.tone} dot title={config.hint}>
      {compact ? config.short : config.label}
    </Badge>
  );
};

export default CorpusStateBadge;

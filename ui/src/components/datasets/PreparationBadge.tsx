import React from "react";
import { PREPARATION_LABELS, PreparationStatus } from "./types";
import { Badge, Tone } from "../ui";

// Preparation state -> semantic tone.
//
// `prepared_with_errors` stays amber rather than green on purpose: the corpus
// is indexable, but some sources failed and the user should know that before
// treating it as complete.
const TONES: Record<PreparationStatus, Tone> = {
  not_prepared: "neutral",
  preparing: "accent",
  prepared: "ok",
  prepared_with_errors: "warn",
  failed: "danger",
};

interface PreparationBadgeProps {
  status: PreparationStatus;
  className?: string;
}

const PreparationBadge: React.FC<PreparationBadgeProps> = ({
  status,
  className,
}) => (
  <Badge tone={TONES[status] ?? "neutral"} dot className={className}>
    {PREPARATION_LABELS[status] ?? status}
  </Badge>
);

export default PreparationBadge;

import React from "react";
import {
  DatasetArtifactOutcome,
} from "../../api/datasetArtifacts";
import { Badge, Tone } from "../ui";

const LABELS: Record<DatasetArtifactOutcome, string> = {
  prepared: "Prepared",
  filtered_out: "Filtered out",
  skipped: "Skipped",
  failed: "Failed",
  in_progress: "In progress",
};

const TONES: Record<DatasetArtifactOutcome, Tone> = {
  prepared: "ok",
  filtered_out: "warn",
  skipped: "neutral",
  failed: "danger",
  in_progress: "accent",
};

const DatasetArtifactOutcomeBadge: React.FC<{
  outcome: DatasetArtifactOutcome;
}> = ({ outcome }) => (
  <Badge tone={TONES[outcome]} dot>
    {LABELS[outcome]}
  </Badge>
);

export default DatasetArtifactOutcomeBadge;

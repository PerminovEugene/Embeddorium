import React from "react";
import { PipelineStatus } from "./types";
import { Badge, Tone } from "../ui";

// Pipeline lifecycle -> semantic tone. Colour meanings are fixed by the design
// system: green only for success, amber for warnings, red only for failure.
const TONES: Record<PipelineStatus, Tone> = {
  pending: "neutral",
  running: "accent",
  completed: "ok",
  failed: "danger",
};

const StatusBadge: React.FC<{ status: PipelineStatus }> = ({ status }) => (
  <Badge tone={TONES[status] ?? "neutral"} dot>
    {status}
  </Badge>
);

export default StatusBadge;

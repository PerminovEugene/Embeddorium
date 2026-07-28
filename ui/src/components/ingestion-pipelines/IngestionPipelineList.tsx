import React from "react";
import { IngestionPipeline } from "./types";
import StatusBadge from "./StatusBadge";
import MasterList, { MasterListItem } from "../common/MasterList";
import { Button } from "../ui";

interface IngestionPipelineListProps {
  pipelines: IngestionPipeline[];
  // Currently selected pipeline (shown read-only in the form), or null.
  selectedId: string | null;
  // Open a pipeline for read-only viewing.
  onSelect: (pipeline: IngestionPipeline) => void;
  // Launch (or relaunch) a pipeline's run.
  onLaunch: (pipeline: IngestionPipeline) => void;
  onDelete: (pipeline: IngestionPipeline) => void;
  // Id of the pipeline whose launch/delete request is in flight, if any.
  busyId: string | null;
  loading?: boolean;
  // Shown when the current page has no rows (the caller distinguishes "no
  // pipelines" from "nothing matches the filter").
  empty?: React.ReactNode;
  // Search box and pagination for the server-paged list.
  header?: React.ReactNode;
  footer?: React.ReactNode;
}

// List of pipelines with per-row status and Launch/Relaunch + Delete actions.
// Rows are selectable to open the pipeline read-only in the form.
const IngestionPipelineList: React.FC<IngestionPipelineListProps> = ({
  pipelines,
  selectedId,
  onSelect,
  onLaunch,
  onDelete,
  busyId,
  loading,
  empty = "No pipelines yet.",
  header,
  footer,
}) => (
  <MasterList<IngestionPipeline>
    items={pipelines}
    getKey={(p) => p.id}
    selectedKey={selectedId}
    onSelect={onSelect}
    loading={loading}
    empty={empty}
    header={header}
    footer={footer}
    className="min-h-0 flex-1"
    renderItem={(p, { selected }) => {
      const busy = busyId === p.id;
      // "running" can't be launched again; pending launches, terminal relaunches.
      const canLaunch = p.status !== "running";
      const launchLabel = p.status === "pending" ? "Launch" : "Relaunch";
      const subtitle = [p.collection, p.embedModel].filter(Boolean).join(" · ");
      return (
        <MasterListItem
          selected={selected}
          title={p.name}
          badge={<StatusBadge status={p.status} />}
          subtitle={subtitle || undefined}
          actions={
            <>
              <Button
                size="sm"
                variant="primary"
                disabled={busy || !canLaunch}
                loading={busy}
                onClick={(e) => {
                  e.stopPropagation();
                  onLaunch(p);
                }}
              >
                {launchLabel}
              </Button>
              <Button
                size="sm"
                variant="danger"
                disabled={busy}
                onClick={(e) => {
                  e.stopPropagation();
                  onDelete(p);
                }}
              >
                Delete
              </Button>
            </>
          }
        />
      );
    }}
  />
);

export default IngestionPipelineList;

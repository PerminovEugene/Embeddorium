import React from "react";
import { Trash2 } from "lucide-react";
import { StoreWipe } from "../../api/system";
import { useSystemReset } from "../../hooks/useSystemReset";
import {
  Button,
  ConfirmDialog,
  ErrorBanner,
  Panel,
  PanelBody,
  PanelHeader,
  WarningBanner,
} from "../ui";

// What the reset clears, and what it counts. Drives both the confirmation copy
// and the result summary, so the two can never describe different operations.
const STORES: { key: keyof ResultStores; label: string; unit: string }[] = [
  { key: "postgres", label: "Postgres", unit: "rows" },
  { key: "qdrant", label: "Qdrant", unit: "collections" },
  { key: "rabbitmq", label: "RabbitMQ", unit: "messages" },
  { key: "files", label: "Artifacts", unit: "paths" },
];

type ResultStores = {
  postgres: StoreWipe;
  qdrant: StoreWipe;
  rabbitmq: StoreWipe;
  files: StoreWipe;
};

/**
 * Danger-zone section: empty every backing store in one action.
 *
 * The confirmation dialog is the whole safety mechanism — there is no undo and
 * no backup — so it names each store and what it loses rather than asking a
 * generic "are you sure?".
 */
export const WorkspaceReset: React.FC = () => {
  const { result, error, running, run, dismiss } = useSystemReset();
  const [confirming, setConfirming] = React.useState(false);

  const confirm = async () => {
    await run();
    setConfirming(false);
  };

  return (
    <Panel>
      <PanelHeader
        title="Reset workspace"
        description="Delete everything this deployment has stored, across all backing services."
      />
      <PanelBody className="flex flex-col gap-3">
        <div className="flex flex-col gap-1.5 text-sm text-ink-dim">
          <p>
            Removes all datasets, documents, chunks, providers, pipelines, runs,
            saved searches and evaluation sets from Postgres; every collection
            from Qdrant; every queued and dead-lettered message from RabbitMQ;
            and the on-disk raw, parsed and run artifacts.
          </p>
          <p className="text-xs text-ink-muted">
            The database schema itself is kept, so the stack stays usable
            immediately afterwards. Stop the workers first if a run is in
            flight — a message already being processed can write new rows after
            the wipe.
          </p>
        </div>

        <div>
          <Button
            variant="danger"
            icon={<Trash2 size={13} />}
            loading={running}
            onClick={() => setConfirming(true)}
          >
            Reset workspace
          </Button>
        </div>

        {error && <ErrorBanner message={error} onDismiss={dismiss} />}

        {result && (
          <div className="flex flex-col gap-2">
            {result.errors.length > 0 && (
              <WarningBanner
                title="Some stores were not cleared"
                message="The reset ran, but these backing services refused or could not be reached. Everything else was wiped; retry once they are back."
                details={result.errors}
              />
            )}
            <ResetSummary result={result} onDismiss={dismiss} />
          </div>
        )}
      </PanelBody>

      <ConfirmDialog
        open={confirming}
        title="Reset workspace"
        message={
          <>
            <span>
              This permanently deletes <strong>all</strong> Embeddorium data:
            </span>
            <ul className="ml-4 list-disc">
              <li>every row in Postgres (datasets, pipelines, evaluations)</li>
              <li>every Qdrant collection</li>
              <li>every message on the pipeline queues</li>
              <li>every raw, parsed and run artifact on disk</li>
            </ul>
            <span>There is no undo.</span>
          </>
        }
        confirmLabel="Delete everything"
        busy={running}
        onConfirm={() => void confirm()}
        onCancel={() => setConfirming(false)}
      />
    </Panel>
  );
};

const ResetSummary: React.FC<{
  result: ResultStores & { errors: string[] };
  onDismiss: () => void;
}> = ({ result, onDismiss }) => (
  <div className="rounded-sm border border-line bg-surface-raised px-2.5 py-2">
    <div className="flex items-start justify-between gap-3">
      <p className="text-xs font-medium text-ink">Reset complete</p>
      <button
        type="button"
        onClick={onDismiss}
        aria-label="Dismiss reset summary"
        className="shrink-0 cursor-pointer text-ink-muted transition-colors duration-150 hover:text-ink"
      >
        ✕
      </button>
    </div>
    <dl className="mt-1.5 grid grid-cols-2 gap-x-4 gap-y-1 sm:grid-cols-4">
      {STORES.map(({ key, label, unit }) => (
        <div key={key} className="min-w-0">
          <dt className="truncate font-mono text-2xs tracking-wide text-ink-muted">
            {label}
          </dt>
          <dd className="font-mono text-sm tabular-nums text-ink">
            {result[key].error ? (
              <span className="text-danger">failed</span>
            ) : (
              <>
                {result[key].removed}{" "}
                <span className="text-2xs text-ink-muted">{unit}</span>
              </>
            )}
          </dd>
        </div>
      ))}
    </dl>
  </div>
);

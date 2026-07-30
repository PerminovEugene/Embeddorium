import React from "react";
import { EvaluationSet } from "../../api/evaluation";
import MasterList, { MasterListItem } from "../common/MasterList";
import CorpusStateBadge from "./CorpusStateBadge";

interface EvaluationSetListProps {
  sets: EvaluationSet[];
  selectedId: string | null;
  onSelect: (set: EvaluationSet) => void;
  loading?: boolean;
  empty?: React.ReactNode;
  // Search box and pagination for the server-paged registry.
  header?: React.ReactNode;
  footer?: React.ReactNode;
}

/**
 * Evaluation-set binding of the shared MasterList.
 *
 * Each row answers the one question the registry is scanned for: is this set
 * ready to run? That is the corpus state plus how much of it is annotated —
 * so the progress bar is row content here, not detail-pane decoration.
 */
const EvaluationSetList: React.FC<EvaluationSetListProps> = ({
  sets,
  selectedId,
  onSelect,
  loading,
  empty = "No evaluation sets yet.",
  header,
  footer,
}) => (
  <MasterList<EvaluationSet>
    items={sets}
    getKey={(s) => s.id}
    selectedKey={selectedId}
    onSelect={onSelect}
    loading={loading}
    empty={empty}
    header={header}
    footer={footer}
    className="min-h-0 flex-1"
    renderItem={(set, { selected }) => (
      <MasterListItem
        selected={selected}
        title={set.name}
        badge={<CorpusStateBadge state={set.corpusState} compact />}
        subtitle={set.datasetName}
        meta={
          <AnnotationProgress
            annotated={set.annotatedCaseCount}
            total={set.caseCount}
          />
        }
      />
    )}
  />
);

/**
 * Annotation coverage for one set.
 *
 * A set with no queries yet reads as "No queries yet" rather than an empty 0%
 * bar: an unstarted set and a fully-unannotated one look identical as a bar,
 * and only the second one is a problem.
 *
 * `caption` is off in the detail pane, where the metric cards above already
 * state the same two numbers and the bar is only carrying the proportion.
 */
export const AnnotationProgress: React.FC<{
  annotated: number;
  total: number;
  caption?: boolean;
}> = ({ annotated, total, caption = true }) => {
  const complete = total > 0 && annotated === total;

  return (
    <div className="flex flex-col gap-1">
      {caption && (
        <span className="text-2xs tabular-nums text-ink-muted">
          {total === 0
            ? "No queries yet"
            : `${annotated}/${total} queries annotated`}
        </span>
      )}
      {total > 0 && (
        <div
          className="h-0.5 w-full overflow-hidden rounded-full bg-surface-raised"
          role="progressbar"
          aria-valuenow={annotated}
          aria-valuemin={0}
          aria-valuemax={total}
          aria-label="Queries annotated"
        >
          <div
            className={complete ? "h-full bg-ok" : "h-full bg-accent"}
            style={{ width: `${(annotated / total) * 100}%` }}
          />
        </div>
      )}
    </div>
  );
};

export default EvaluationSetList;

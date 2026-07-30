import React from "react";
import { Link } from "react-router-dom";
import { Copy, ListChecks, Play, Trash2 } from "lucide-react";
import { UseFormReturn } from "react-hook-form";
import { EvaluationSet } from "../../api/evaluation";
import { NewEvaluationSetValues } from "../../hooks/useEvaluationSets";
import { Dataset } from "../datasets/types";
import {
  Button,
  Field,
  KeyValueList,
  MetricCard,
  MetricGrid,
  PanelBody,
  Section,
  Select,
  TextInput,
  Textarea,
} from "../ui";
import { AnnotationProgress } from "./EvaluationSetList";

interface EvaluationSetDetailProps {
  set: EvaluationSet;
  busy: boolean;
  onDuplicate: (set: EvaluationSet) => void;
  onDelete: (set: EvaluationSet) => void;
}

/**
 * The selected set, in the detail column.
 *
 * Reading order follows the question being asked: can I run this, how much of
 * it is done, and what is it bound to. The two ways out of this pane —
 * annotate, or run — are the pinned actions at the bottom, matching every
 * other detail pane in the app.
 */
export const EvaluationSetDetail: React.FC<EvaluationSetDetailProps> = ({
  set,
  busy,
  onDuplicate,
  onDelete,
}) => (
  <>
    <div className="min-h-0 flex-1 overflow-y-auto">
      <Section title="Coverage">
        <MetricGrid>
          <MetricCard
            label="queries"
            value={set.caseCount}
            hint="Search queries in this set."
          />
          <MetricCard
            label="annotated"
            value={set.annotatedCaseCount}
            tone={
              set.caseCount > 0 && set.annotatedCaseCount === set.caseCount
                ? "ok"
                : "neutral"
            }
            hint="Queries with at least one marked passage."
          />
          <MetricCard
            label="passages"
            value={set.judgmentCount}
            hint="Relevance judgments marked across every query."
          />
        </MetricGrid>
        <div className="mt-2.5">
          <AnnotationProgress
            annotated={set.annotatedCaseCount}
            total={set.caseCount}
            caption={false}
          />
        </div>
      </Section>

      <Section title="Bound dataset">
        <KeyValueList
          entries={[
            { label: "Dataset", value: set.datasetName },
            { label: "Preparation generation", value: set.corpusGeneration },
            {
              label: "Corpus fingerprint",
              value: set.corpusFingerprint ?? "not pinned",
            },
          ]}
        />
        <p className="type-meta mt-2 text-ink-muted">
          A set pins its dataset's corpus once, at creation. Every query in it
          annotates that same corpus, which is why the annotation workspace
          never asks for a dataset again.
        </p>
      </Section>

      {set.description && (
        <Section title="Description">
          <p className="text-ink-dim">{set.description}</p>
        </Section>
      )}
    </div>

    {/* Pinned actions, matching the provider and dataset detail panes. */}
    <div className="flex shrink-0 flex-wrap items-center gap-1.5 border-t border-line bg-surface-panel px-3 py-2">
      <Link to={`/evaluation/${set.id}`}>
        <Button variant="primary" icon={<ListChecks size={12} />}>
          Open &amp; annotate
        </Button>
      </Link>
      <Link to={`/evaluation/${set.id}/runs`}>
        <Button icon={<Play size={12} />}>Runs</Button>
      </Link>
      <div className="ml-auto flex items-center gap-1.5">
        <Button
          icon={<Copy size={12} />}
          disabled={busy}
          onClick={() => onDuplicate(set)}
        >
          Duplicate
        </Button>
        <Button
          variant="danger"
          icon={<Trash2 size={12} />}
          disabled={busy}
          onClick={() => onDelete(set)}
        >
          Delete
        </Button>
      </div>
    </div>
  </>
);

interface NewEvaluationSetFormProps {
  form: UseFormReturn<NewEvaluationSetValues>;
  datasets: Dataset[];
  busy: boolean;
  onSubmit: (values: NewEvaluationSetValues) => void;
}

/**
 * The create form, shown in the detail column when nothing is selected —
 * the same "null selection means create" rule the other registries use.
 */
export const NewEvaluationSetForm: React.FC<NewEvaluationSetFormProps> = ({
  form,
  datasets,
  busy,
  onSubmit,
}) => {
  const { register, handleSubmit } = form;

  return (
    <form
      onSubmit={handleSubmit(onSubmit)}
      className="flex min-h-0 flex-1 flex-col"
    >
      <PanelBody className="min-h-0 flex-1 overflow-y-auto">
        <div className="flex max-w-xl flex-col gap-3">
          <Field label="Name" htmlFor="eval-set-name" required>
            <TextInput
              id="eval-set-name"
              placeholder="Support questions v1"
              {...register("name", { required: true })}
            />
          </Field>

          <Field
            label="Prepared dataset"
            htmlFor="eval-set-dataset"
            required
            description="The set pins this dataset's corpus as it is now. Chosen once — every query in the set annotates the same corpus."
          >
            <Select
              id="eval-set-dataset"
              options={datasets.map((dataset) => ({
                value: dataset.id,
                label: dataset.name,
              }))}
              {...register("datasetId", { required: true })}
            />
          </Field>

          <Field
            label="Description"
            htmlFor="eval-set-description"
            description="What information need this benchmark covers."
          >
            <Textarea
              id="eval-set-description"
              {...register("description")}
            />
          </Field>

          {datasets.length === 0 && (
            <p className="type-meta text-ink-muted">
              No prepared datasets available. Prepare a dataset first — a set
              cannot exist without a corpus to pin.
            </p>
          )}
        </div>
      </PanelBody>

      <div className="flex shrink-0 items-center gap-1.5 border-t border-line bg-surface-panel px-3 py-2">
        <Button
          type="submit"
          variant="primary"
          loading={busy}
          disabled={datasets.length === 0}
        >
          Create set
        </Button>
      </div>
    </form>
  );
};

import React, { useEffect, useMemo, useState } from "react";
import Field from "../common/Field";
import TextInput from "../common/TextInput";
import MultiSelectDropdown from "../common/MultiSelectDropdown";
import ActorSection from "../actor-settings/ActorSection";
import { providerOptions } from "../actor-settings/SettingControl";
import {
  ActorConfigMap,
  ActorDef,
  ActorSettings,
  SettingField,
  SettingValue,
} from "../actor-settings/types";
import { Provider } from "../providers/types";
import { Dataset, DatasetSourceType, isIndexable } from "../datasets/types";
import {
  DEFAULT_CHUNKER,
  chunkDocumentFields,
  chunkerRestrictions,
  embedChunksFields,
  indexingActorChain,
} from "./actors";
import {
  IngestionPipeline,
  IngestionPipelineFormValues,
} from "./types";

interface IngestionPipelineFormProps {
  // The pipeline to edit, or null to create a new one.
  pipeline: IngestionPipeline | null;
  // Available providers/datasets to choose from.
  providers: Provider[];
  datasets: Dataset[];
  // Per-actor strategy configs discovered from the backend (GET
  // /actor-configs); feed every plugin-backed actor's settings fields —
  // including chunk_document's chunker picker and embed_chunks' provider field.
  actorConfigs: ActorConfigMap;
  onSubmit: (values: IngestionPipelineFormValues) => void;
  // Delete the pipeline being edited. Only rendered when editing.
  onDelete?: () => void;
  submitting?: boolean;
  // When true the form is shown read-only — existing pipelines can't be edited.
  disabled?: boolean;
}

const EMPTY_VALUES: IngestionPipelineFormValues = {
  name: "",
  datasetIds: [],
  actorSettings: {},
};

const toFormValues = (
  pipeline: IngestionPipeline | null
): IngestionPipelineFormValues =>
  pipeline
    ? {
        name: pipeline.name,
        datasetIds: [...pipeline.datasetIds],
        actorSettings: structuredClone(pipeline.actorSettings),
      }
    : structuredClone(EMPTY_VALUES);

const IngestionPipelineForm: React.FC<IngestionPipelineFormProps> = ({
  pipeline,
  providers,
  datasets,
  actorConfigs,
  onSubmit,
  onDelete,
  submitting = false,
  disabled = false,
}) => {
  const [values, setValues] = useState<IngestionPipelineFormValues>(
    toFormValues(pipeline)
  );
  const [nameError, setNameError] = useState<string | null>(null);

  // Re-prefill whenever the selection changes (including the switch to "create
  // new", where pipeline is null).
  useEffect(() => {
    setValues(toFormValues(pipeline));
    setNameError(null);
  }, [pipeline]);

  // Default the embed_chunks provider to the first embedding provider once the
  // providers list is available, unless one is already selected (e.g. editing
  // an existing pipeline). Keeps the stored value in sync so it's persisted on
  // submit. Re-runs on selection change so a freshly-created pipeline is
  // pre-filled too.
  useEffect(() => {
    if (disabled) return;
    const opts = providerOptions(providers);
    if (opts.length === 0) return;
    setValues((prev) => {
      if (prev.actorSettings["embed_chunks"]?.["provider"]) return prev;
      return {
        ...prev,
        actorSettings: {
          ...prev.actorSettings,
          embed_chunks: {
            ...prev.actorSettings["embed_chunks"],
            provider: opts[0].value,
          },
        },
      };
    });
  }, [pipeline, providers, disabled]);

  // Source types of the selected datasets. Indexing itself doesn't vary by
  // source type (it reads canonical documents either way), but the form still
  // refuses to mix web and local datasets in one pipeline.
  const sourceTypes = useMemo<Set<DatasetSourceType>>(() => {
    const types = new Set<DatasetSourceType>();
    for (const id of values.datasetIds) {
      const dataset = datasets.find((d) => d.id === id);
      if (dataset) types.add(dataset.sourceType);
    }
    return types;
  }, [values.datasetIds, datasets]);

  // Datasets that are selected but not prepared. Launching such a pipeline is
  // rejected by the server (409), so warn at configure time rather than letting
  // the user discover it on launch.
  const unpreparedNames = useMemo<string[]>(
    () =>
      values.datasetIds
        .map((id) => datasets.find((d) => d.id === id))
        .filter((d): d is Dataset => d != null && !isIndexable(d))
        .map((d) => d.name),
    [values.datasetIds, datasets]
  );

  // Indexing actors only; preparation actors are configured on the dataset.
  const actorChain = useMemo<ActorDef[]>(() => indexingActorChain(), []);

  // Currently-selected chunker (defaults to the backend default). Drives which
  // dynamic settings fields the chunk_document actor renders.
  const selectedChunker = String(
    values.actorSettings["chunk_document"]?.["chunker"] ?? DEFAULT_CHUNKER
  );

  // Actor settings are discovered at runtime, so replace each actor's static
  // (empty) settings with its resolved fields: chunk_document gets the chunker
  // picker + the selected chunker's fields, embed_chunks its plugin-declared
  // provider field. Non-plugin actors pass through unchanged. Used for both
  // rendering and submit so the persisted payload matches exactly what's shown.
  const resolvedChain = useMemo<ActorDef[]>(
    () =>
      actorChain.map((actor) => {
        if (actor.key === "chunk_document") {
          return {
            ...actor,
            settings: chunkDocumentFields(actorConfigs, selectedChunker),
            note:
              chunkerRestrictions(actorConfigs, selectedChunker) || undefined,
          };
        }
        if (actor.key === "embed_chunks") {
          return { ...actor, settings: embedChunksFields(actorConfigs) };
        }
        return actor;
      }),
    [actorChain, selectedChunker, actorConfigs]
  );

  const getSetting = (actorKey: string, field: SettingField): SettingValue =>
    values.actorSettings[actorKey]?.[field.key] ?? field.default;

  const setSetting = (
    actorKey: string,
    settingKey: string,
    value: SettingValue
  ) =>
    setValues((prev) => ({
      ...prev,
      actorSettings: {
        ...prev.actorSettings,
        [actorKey]: { ...prev.actorSettings[actorKey], [settingKey]: value },
      },
    }));

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!values.name.trim()) {
      setNameError("Name is required");
      return;
    }
    // Persist only the settings for actors currently in the chain, filling in
    // defaults so the payload is fully resolved. Uses the resolved chain so the
    // chunk_document block carries the selected chunker + its dynamic fields.
    const actorSettings: ActorSettings = {};
    for (const actor of resolvedChain) {
      actorSettings[actor.key] = Object.fromEntries(
        actor.settings.map((f) => [f.key, getSetting(actor.key, f)])
      );
    }
    onSubmit({ ...values, name: values.name.trim(), actorSettings });
  };

  // A pipeline's actor chain is derived from a single source type, so mixing
  // web and local datasets isn't allowed. Once one type is selected, lock the
  // options of the other type until the selection is cleared.
  const lockedSourceType: DatasetSourceType | null =
    sourceTypes.size === 1 ? [...sourceTypes][0] : null;

  const datasetOptions = datasets.map((d) => ({
    id: d.id,
    label: d.name,
    sublabel: d.sourceType,
    disabled:
      lockedSourceType !== null && d.sourceType !== lockedSourceType,
  }));

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-4">
      <Field label="Name" htmlFor="name" error={nameError ?? undefined}>
        <TextInput
          id="name"
          placeholder="Pipeline name"
          value={values.name}
          disabled={disabled}
          onChange={(e) => {
            setValues((prev) => ({ ...prev, name: e.target.value }));
            if (nameError) setNameError(null);
          }}
        />
      </Field>

      <Field label="Datasets">
        <MultiSelectDropdown
          options={datasetOptions}
          value={values.datasetIds}
          onChange={(datasetIds) =>
            setValues((prev) => ({ ...prev, datasetIds }))
          }
          placeholder="Select datasets…"
          emptyMessage="No datasets yet — create one first."
          disabled={disabled}
        />
        {lockedSourceType && (
          <p className="text-xs text-emd-placeholder mt-1">
            Web and file datasets can't be mixed in one pipeline. Clear the
            selection to switch source type.
          </p>
        )}
      </Field>

      {/* A pipeline indexes a prepared corpus; launching against an unprepared
          dataset is rejected server-side, so surface it while configuring. */}
      {!disabled && unpreparedNames.length > 0 && (
        <p className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded px-3 py-2">
          Not prepared yet: {unpreparedNames.join(", ")}. Prepare
          {unpreparedNames.length > 1 ? " these datasets" : " this dataset"} on
          the Datasets page before launching — indexing reads the parsed
          documents preparation produces.
        </p>
      )}

      {/* Indexing actors. Source fetching and parsing are configured on the
          dataset itself, so they are not part of this chain. */}
      <div className="flex flex-col gap-3">
        <h4 className="text-emd-text font-semibold text-sm uppercase tracking-wide">
          Indexing actors
        </h4>
        {resolvedChain.map((actor) => (
          <ActorSection
            key={actor.key}
            actor={actor}
            providers={providers}
            disabled={disabled}
            getSetting={(field) => getSetting(actor.key, field)}
            setSetting={(field, value) =>
              setSetting(actor.key, field.key, value)
            }
          />
        ))}
      </div>

      {/* Existing pipelines are read-only, so the action row is create-only. */}
      {!disabled && (
        <div className="flex items-center gap-3">
          <button
            type="submit"
            disabled={submitting}
            className="px-4 py-2 rounded-md bg-emd-accent text-emd-button-text font-semibold hover:bg-emd-primary transition-colors duration-200 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {pipeline ? "Save changes" : "Create pipeline"}
          </button>

          {pipeline && onDelete && (
            <button
              type="button"
              onClick={onDelete}
              disabled={submitting}
              className="px-4 py-2 rounded-md border border-red-500 text-red-600 font-semibold hover:bg-red-500 hover:text-white transition-colors duration-200 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
            >
              Delete
            </button>
          )}
        </div>
      )}
    </form>
  );
};

export default IngestionPipelineForm;

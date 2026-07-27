import React from "react";
import { useForm, Controller } from "react-hook-form";
import { Info, Save, Trash2 } from "lucide-react";
import { ModelScanner } from "./ModelScanner";
import {
  ModelType,
  Provider,
  ProviderConfigField,
  ProviderFormValues,
  ProviderTypeConfig,
} from "./types";
import {
  Badge,
  Button,
  Checkbox,
  CodeValue,
  Field,
  NumberInput,
  Section,
  Select,
  SelectOption,
  TextInput,
  cx,
} from "../ui";

const MODEL_TYPE_LABELS: Record<ModelType, string> = {
  embedding: "Embedding",
  text: "Text",
  "long-text": "Long text",
  reranker: "Reranker",
  "cross-encoder": "Cross encoder",
};

/** Connection fields live on the provider; model fields on the capability. */
const modelFieldsFor = (
  config: ProviderTypeConfig,
  modelType: ModelType
): ProviderConfigField[] =>
  config.modelTypes.find((m) => m.modelType === modelType)?.fields ?? [];

const allFieldsFor = (
  config: ProviderTypeConfig,
  modelType: ModelType
): ProviderConfigField[] => [
  ...config.fields,
  ...modelFieldsFor(config, modelType),
];

/**
 * A provider name proposed for a scanned model, e.g. `ollama` +
 * `nomic-embed-text:latest` -> `ollama-nomic-embed-text`. Only ever used to
 * pre-fill a blank name on a new provider — an existing or typed-in name is
 * never overwritten.
 */
const suggestedName = (providerType: string, modelName: string) =>
  `${providerType}-${modelName.replace(/:latest$/, "").replace(/[/:]/g, "-")}`;

/** Build the form values for a provider, or the defaults for a new one. */
function valuesFor(
  provider: Provider | null,
  configs: ProviderTypeConfig[]
): ProviderFormValues {
  if (provider) {
    const config = configs.find((c) => c.name === provider.providerType);
    return {
      name: provider.name,
      providerType: provider.providerType,
      modelType: provider.modelType,
      // Start from the schema defaults so a field added to a provider plugin
      // after this row was saved still renders with a sane value.
      config: {
        ...Object.fromEntries(
          (config ? allFieldsFor(config, provider.modelType) : []).map((f) => [
            f.key,
            f.default,
          ])
        ),
        ...provider.config,
      },
    };
  }
  const first = configs[0];
  if (!first) {
    return { name: "", providerType: "", modelType: "embedding", config: {} };
  }
  const modelType = first.supportedModelTypes[0] ?? "embedding";
  return {
    name: "",
    providerType: first.name,
    modelType,
    config: Object.fromEntries(
      allFieldsFor(first, modelType).map((f) => [f.key, f.default])
    ),
  };
}

interface ProviderDetailProps {
  // null means "create new".
  provider: Provider | null;
  providerConfigs: ProviderTypeConfig[];
  onSubmit: (values: ProviderFormValues) => void;
  onDelete: () => void;
  onCancel: () => void;
  submitting: boolean;
}

/**
 * Provider detail form.
 *
 * Fields are driven entirely by the `/providers/configs` schema, grouped along
 * the API's own two-level structure: provider-level `fields` are the
 * connection, and the selected capability's `fields` are the model. Groups with
 * no fields are omitted rather than rendered empty — a mock provider has no
 * connection to configure, so it shows no connection section.
 *
 * There is deliberately no "Test connection" action or health readout: the
 * backend exposes no endpoint to test a provider or report its latency, and a
 * control that cannot do what it says is worse than its absence.
 */
export const ProviderDetail: React.FC<ProviderDetailProps> = ({
  provider,
  providerConfigs,
  onSubmit,
  onDelete,
  onCancel,
  submitting,
}) => {
  const {
    register,
    handleSubmit,
    watch,
    reset,
    control,
    setValue,
    getValues,
    formState: { errors, isDirty },
  } = useForm<ProviderFormValues>({
    defaultValues: valuesFor(provider, providerConfigs),
    mode: "onBlur",
  });

  // Re-seed the form whenever the selected record (or the schema) changes.
  React.useEffect(() => {
    reset(valuesFor(provider, providerConfigs));
  }, [provider, providerConfigs, reset]);

  const providerType = watch("providerType");
  const modelType = watch("modelType");

  const selectedConfig = React.useMemo(
    () => providerConfigs.find((c) => c.name === providerType),
    [providerConfigs, providerType]
  );

  const connectionFields = selectedConfig?.fields ?? [];
  const modelFields = selectedConfig
    ? modelFieldsFor(selectedConfig, modelType)
    : [];

  /** Switching provider type resets config to that type's defaults. */
  const onProviderTypeChange = (nextType: string) => {
    const config = providerConfigs.find((c) => c.name === nextType);
    if (!config) return;
    const nextModelType = config.supportedModelTypes.includes(modelType)
      ? modelType
      : (config.supportedModelTypes[0] ?? "embedding");
    setValue("providerType", nextType, { shouldDirty: true });
    setValue("modelType", nextModelType, { shouldDirty: true });
    setValue(
      "config",
      Object.fromEntries(
        allFieldsFor(config, nextModelType).map((f) => [f.key, f.default])
      ),
      { shouldDirty: true }
    );
  };

  /** Switching capability keeps connection values, re-seeds model defaults. */
  const onModelTypeChange = (nextModelType: ModelType) => {
    if (!selectedConfig) return;
    setValue("modelType", nextModelType, { shouldDirty: true });
    const current = watch("config");
    setValue(
      "config",
      {
        ...Object.fromEntries(
          selectedConfig.fields.map((f) => [f.key, current[f.key] ?? f.default])
        ),
        ...Object.fromEntries(
          modelFieldsFor(selectedConfig, nextModelType).map((f) => [
            f.key,
            f.default,
          ])
        ),
      },
      { shouldDirty: true }
    );
  };

  /**
   * Applies a scanned model to the form under the capability being configured
   * — the scan only ever offers models that can serve it.
   */
  const applyScannedModel = (modelName: string) => {
    setValue("config.model_name", modelName, {
      shouldDirty: true,
      shouldValidate: true,
    });
    // A blank name on a new provider is a chore, not a decision — fill it in.
    // Anything the user already typed stands.
    if (!provider && !getValues("name").trim()) {
      setValue("name", suggestedName(providerType, modelName), {
        shouldDirty: true,
      });
    }
  };

  if (providerConfigs.length === 0) {
    return (
      <p className="p-3 text-[12px] text-ink-muted">
        No provider types available from the API.
      </p>
    );
  }

  const providerTypeOptions: SelectOption[] = providerConfigs.map((c) => ({
    value: c.name,
    label: c.label,
  }));
  const modelTypeOptions: SelectOption[] = (
    selectedConfig?.supportedModelTypes ?? []
  ).map((m) => ({ value: m, label: MODEL_TYPE_LABELS[m] ?? m }));

  const submit = handleSubmit((values) =>
    onSubmit({ ...values, name: values.name.trim() })
  );

  return (
    <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto">
        <Section
          title="Identity"
          description="How this provider is named and what it is used for."
        >
          <div className="grid gap-3 sm:grid-cols-2">
            <Field
              label="Name"
              htmlFor="provider-name"
              required
              error={errors.name?.message}
              className="sm:col-span-2"
            >
              <TextInput
                id="provider-name"
                placeholder="e.g. ollama-nomic-embed"
                invalid={Boolean(errors.name)}
                aria-describedby={
                  errors.name ? "provider-name-error" : undefined
                }
                {...register("name", {
                  required: "Name is required",
                  validate: (v) =>
                    v.trim().length > 0 || "Name cannot be blank",
                })}
              />
            </Field>

            <Field label="Provider type" htmlFor="provider-type">
              <Controller
                control={control}
                name="providerType"
                render={({ field }) => (
                  <Select
                    id="provider-type"
                    options={providerTypeOptions}
                    value={field.value}
                    onChange={(e) => onProviderTypeChange(e.target.value)}
                  />
                )}
              />
            </Field>

            <Field label="Capability" htmlFor="provider-model-type">
              <Controller
                control={control}
                name="modelType"
                render={({ field }) => (
                  <Select
                    id="provider-model-type"
                    options={modelTypeOptions}
                    value={field.value}
                    onChange={(e) =>
                      onModelTypeChange(e.target.value as ModelType)
                    }
                  />
                )}
              />
            </Field>
          </div>

          {selectedConfig && (
            <div className="mt-3 flex items-start gap-2 rounded-sm border border-line bg-surface-input px-2.5 py-2">
              <Info
                aria-hidden
                size={13}
                className="mt-px shrink-0 text-accent"
              />
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-1.5">
                  <Badge tone="neutral" mono>
                    {selectedConfig.name}
                  </Badge>
                  <Badge
                    tone={
                      selectedConfig.type === "builtin" ? "secondary" : "accent"
                    }
                  >
                    {selectedConfig.type}
                  </Badge>
                </div>
                <p className="mt-1 text-[11px] text-ink-dim">
                  {selectedConfig.description}
                </p>
              </div>
            </div>
          )}
        </Section>

        {/* Connection — omitted entirely for in-process providers. */}
        {connectionFields.length > 0 && (
          <Section
            title="Connection"
            description="Endpoint this provider talks to."
          >
            <div className="grid gap-3 sm:grid-cols-2">
              {connectionFields.map((field) => (
                <ConfigControl
                  key={field.key}
                  field={field}
                  register={register}
                  control={control}
                  error={errors.config?.[field.key]?.message as string}
                />
              ))}
            </div>
          </Section>
        )}

        {modelFields.length > 0 && (
          <Section
            title="Model configuration"
            description={`Settings for the ${
              MODEL_TYPE_LABELS[modelType] ?? modelType
            } capability.`}
          >
            <div className="grid gap-3 sm:grid-cols-2">
              {modelFields.map((field) => (
                <ConfigControl
                  key={field.key}
                  field={field}
                  register={register}
                  control={control}
                  error={errors.config?.[field.key]?.message as string}
                />
              ))}
            </div>

            {/* Offered only where the provider can actually enumerate its
                models — the mock and plain OpenAI endpoints show nothing. */}
            {selectedConfig?.supportsModelDiscovery && (
              <ModelScanner
                providerType={providerType}
                getConfig={() => getValues("config")}
                modelType={modelType}
                detectableModelTypes={
                  selectedConfig.detectableModelTypes ?? []
                }
                currentModelName={String(watch("config.model_name") ?? "")}
                modelTypeLabel={MODEL_TYPE_LABELS[modelType] ?? modelType}
                onApply={applyScannedModel}
              />
            )}
          </Section>
        )}

        {connectionFields.length === 0 && modelFields.length === 0 && (
          <Section title="Configuration">
            <p className="text-[11px] text-ink-muted">
              This provider takes no additional configuration.
            </p>
          </Section>
        )}

        {provider && (
          <Section title="Record" collapsible defaultOpen={false}>
            <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
              <dt className="text-[11px] text-ink-muted">Provider ID</dt>
              <dd>
                <CodeValue value={provider.id} copyable />
              </dd>
              <dt className="text-[11px] text-ink-muted">Created</dt>
              <dd>
                <CodeValue value={provider.createdAt ?? null} />
              </dd>
            </dl>
          </Section>
        )}
      </div>

      {/* Sticky action bar — the primary action stays reachable however long
          the form grows. */}
      <div className="flex shrink-0 items-center gap-1.5 border-t border-line bg-surface-panel px-3 py-2">
        {provider && (
          <Button
            variant="danger"
            icon={<Trash2 size={12} />}
            onClick={onDelete}
            disabled={submitting}
          >
            Delete
          </Button>
        )}
        <div className="ml-auto flex items-center gap-1.5">
          {isDirty && (
            <span className="text-[11px] text-warn">Unsaved changes</span>
          )}
          <Button onClick={onCancel} disabled={submitting}>
            Cancel
          </Button>
          <Button
            type="submit"
            variant="primary"
            icon={<Save size={12} />}
            loading={submitting}
            disabled={Boolean(provider) && !isDirty}
          >
            {provider ? "Save changes" : "Create provider"}
          </Button>
        </div>
      </div>
    </form>
  );
};

type Register = ReturnType<typeof useForm<ProviderFormValues>>["register"];
type Control = ReturnType<typeof useForm<ProviderFormValues>>["control"];

interface ConfigControlProps {
  field: ProviderConfigField;
  register: Register;
  control: Control;
  error?: string;
}

/**
 * Renders one schema-declared config field. The control type, bounds and
 * requiredness all come from the API's field spec — nothing is hardcoded per
 * provider.
 */
const ConfigControl: React.FC<ConfigControlProps> = ({
  field,
  register,
  control,
  error,
}) => {
  const id = `provider-config-${field.key}`;
  const path = `config.${field.key}` as const;

  if (field.type === "checkbox") {
    return (
      <Controller
        control={control}
        name={path}
        render={({ field: rhf }) => (
          <Checkbox
            id={id}
            label={field.label}
            checked={Boolean(rhf.value)}
            onChange={(e) => rhf.onChange(e.target.checked)}
          />
        )}
      />
    );
  }

  if (field.type === "select") {
    return (
      <Field label={field.label} htmlFor={id} error={error} required={field.required}>
        <Controller
          control={control}
          name={path}
          render={({ field: rhf }) => (
            <Select
              id={id}
              options={field.options ?? []}
              value={String(rhf.value ?? "")}
              onChange={rhf.onChange}
              invalid={Boolean(error)}
            />
          )}
        />
      </Field>
    );
  }

  if (field.type === "number") {
    return (
      <Field
        label={field.label}
        htmlFor={id}
        error={error}
        required={field.required}
        description={
          field.min != null && field.max != null
            ? `${field.min}–${field.max}`
            : undefined
        }
      >
        <NumberInput
          id={id}
          min={field.min ?? undefined}
          max={field.max ?? undefined}
          placeholder={field.placeholder ?? undefined}
          invalid={Boolean(error)}
          {...register(path, {
            // Empty stays null: an optional numeric field (e.g. port) must be
            // sendable as "unset" rather than coerced to 0 or NaN.
            setValueAs: (v) =>
              v === "" || v === null || v === undefined ? null : Number(v),
            validate: (value) => {
              if (value === null || value === undefined || value === "") {
                return field.required ? `${field.label} is required` : true;
              }
              const n = Number(value);
              if (Number.isNaN(n)) return `${field.label} must be a number`;
              if (field.min != null && n < field.min) {
                return `${field.label} must be at least ${field.min}`;
              }
              if (field.max != null && n > field.max) {
                return `${field.label} must be at most ${field.max}`;
              }
              return true;
            },
          })}
        />
      </Field>
    );
  }

  // Secrets render as password inputs so they aren't shoulder-readable.
  const isSecret = field.key === "api_key";
  return (
    <Field
      label={field.label}
      htmlFor={id}
      error={error}
      required={field.required}
    >
      <TextInput
        id={id}
        type={isSecret ? "password" : "text"}
        autoComplete={isSecret ? "off" : undefined}
        mono={!isSecret}
        placeholder={field.placeholder ?? undefined}
        invalid={Boolean(error)}
        className={cx(isSecret && "font-mono")}
        {...register(path, {
          validate: (value) =>
            !field.required || String(value ?? "").trim().length > 0
              ? true
              : `${field.label} is required`,
        })}
      />
    </Field>
  );
};

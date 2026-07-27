export type ProviderType = string;

export type ModelType =
  | "embedding"
  | "text"
  | "long-text"
  | "reranker"
  | "cross-encoder";

export type ProviderConfigValue = string | number | boolean | null;

export interface Provider {
  id: string;
  name: string;
  providerType: ProviderType;
  modelType: ModelType;
  config: Record<string, ProviderConfigValue>;
  createdAt?: string | null;
}

export interface ProviderConfigField {
  key: string;
  label: string;
  type: "text" | "number" | "checkbox" | "select";
  default: ProviderConfigValue;
  min?: number | null;
  max?: number | null;
  options?: { value: string; label: string }[] | null;
  placeholder?: string | null;
  required?: boolean;
}

export interface ProviderTypeConfig {
  name: string;
  label: string;
  description: string;
  type: "builtin" | "remote";
  // True when this provider type can enumerate the models its server is
  // running, i.e. when "Scan for models" is offered. False for the mock and for
  // plain OpenAI-compatible endpoints.
  supportsModelDiscovery?: boolean;
  // The capabilities a scan can positively identify. A scanned model that does
  // not claim a capability in this list has been ruled out for it; for any
  // other capability the scan is simply uninformative.
  detectableModelTypes?: ModelType[];
  supportedModelTypes: ModelType[];
  fields: ProviderConfigField[];
  modelTypes: {
    modelType: ModelType;
    label: string;
    fields: ProviderConfigField[];
  }[];
}

/**
 * One model found by scanning a provider's server.
 *
 * `modelTypes` are the capabilities the *server* claims for the model, already
 * narrowed to the ones the provider serves. `[]` means it claimed none of them;
 * `null` means it did not answer for this model, which rules the model out of
 * nothing.
 */
export interface DiscoveredModel {
  name: string;
  modelTypes: ModelType[] | null;
  description?: string | null;
}

export interface ProviderFormValues {
  name: string;
  providerType: ProviderType;
  modelType: ModelType;
  config: Record<string, ProviderConfigValue>;
}

import React from "react";
import { Boxes, Plus } from "lucide-react";
import { Provider, ProviderTypeConfig } from "./types";
import MasterList, { MasterListItem } from "../common/MasterList";
import {
  Badge,
  Button,
  EmptyState,
  Pagination,
  PanelHeader,
  ProviderBadge,
  SearchInput,
  SkeletonRows,
  cx,
} from "../ui";

// Runtime facet. Mirrors `ProviderTypeConfig.type` from the API — `builtin`
// providers run in-process, `remote` ones talk to an HTTP endpoint. Resolved
// server-side, since it is a property of the plugin rather than of the row.
type RuntimeFilter = "builtin" | "remote";

interface ProviderRegistryProps {
  providers: Provider[];
  providerConfigs: ProviderTypeConfig[];
  selectedId: string | null;
  onSelect: (provider: Provider) => void;
  onCreateNew: () => void;
  // True while the "new provider" draft is the active detail view.
  creating: boolean;
  loading: boolean;
  // Server-side filter, facet and paging state, owned by `useProviders`.
  total: number;
  query: string;
  onQueryChange: (next: string) => void;
  modelType: string | null;
  onModelTypeChange: (next: string | null) => void;
  runtime: RuntimeFilter | null;
  onRuntimeChange: (next: RuntimeFilter | null) => void;
  limit: number;
  onLimitChange: (next: number) => void;
  offset: number;
  onOffsetChange: (next: number) => void;
}

/**
 * Searchable provider registry (the master column).
 *
 * Facets are derived from the provider-type metadata the API returns, so they
 * stay correct as provider plugins are added or removed — nothing here is a
 * hardcoded list of provider names.
 */
export const ProviderRegistry: React.FC<ProviderRegistryProps> = ({
  providers,
  providerConfigs,
  selectedId,
  onSelect,
  onCreateNew,
  creating,
  loading,
  total,
  query,
  onQueryChange,
  modelType,
  onModelTypeChange,
  runtime,
  onRuntimeChange,
  limit,
  onLimitChange,
  offset,
  onOffsetChange,
}) => {
  const configByName = React.useMemo(
    () => new Map(providerConfigs.map((c) => [c.name, c])),
    [providerConfigs]
  );

  // Capability options come from the plugin registry rather than from the rows
  // on screen: deriving them from the current page would make a facet vanish as
  // soon as the reader paged past the last provider using it.
  const capabilities = React.useMemo(
    () =>
      Array.from(
        new Set(providerConfigs.flatMap((c) => c.supportedModelTypes ?? [])),
      ).sort(),
    [providerConfigs]
  );

  const filtering = Boolean(query.trim()) || modelType !== null || runtime !== null;

  return (
    <div className="flex min-h-0 flex-col">
      <PanelHeader
        title="Registry"
        description={filtering ? `${total} matching` : `${total} configured`}
        actions={
          <Button
            size="sm"
            variant={creating ? "primary" : "secondary"}
            icon={<Plus size={12} />}
            onClick={onCreateNew}
          >
            New provider
          </Button>
        }
      />

      <div className="flex flex-col gap-1.5 border-b border-line p-2">
        <SearchInput
          value={query}
          onValueChange={onQueryChange}
          placeholder="Filter by name, type or model…"
          aria-label="Filter providers"
        />
        <div className="flex flex-wrap gap-1">
          <FilterChip
            active={modelType === null && runtime === null}
            onClick={() => {
              onModelTypeChange(null);
              onRuntimeChange(null);
            }}
          >
            All
          </FilterChip>
          {capabilities.map((cap) => (
            <FilterChip
              key={cap}
              active={modelType === cap}
              onClick={() => onModelTypeChange(modelType === cap ? null : cap)}
            >
              {cap}
            </FilterChip>
          ))}
          {(["builtin", "remote"] as const).map((rt) => (
            <FilterChip
              key={rt}
              active={runtime === rt}
              onClick={() => onRuntimeChange(runtime === rt ? null : rt)}
            >
              {rt}
            </FilterChip>
          ))}
        </div>
      </div>

      {loading || providers.length === 0 ? (
        <div className="min-h-0 flex-1 overflow-y-auto">
          {loading ? (
            <SkeletonRows rows={6} />
          ) : !filtering ? (
            <EmptyState
              icon={<Boxes size={18} />}
              title="No providers configured"
              description="Add an embedding, reranking or cross-encoder provider to start indexing and searching."
              size="inline"
              action={
                <Button size="sm" variant="primary" onClick={onCreateNew}>
                  Add provider
                </Button>
              }
            />
          ) : (
            <EmptyState
              title="No providers match these filters"
              size="inline"
              action={
                <Button
                  size="sm"
                  onClick={() => {
                    onQueryChange("");
                    onModelTypeChange(null);
                    onRuntimeChange(null);
                  }}
                >
                  Clear filters
                </Button>
              }
            />
          )}
        </div>
      ) : (
        <MasterList<Provider>
          items={providers}
          getKey={(p) => p.id}
          selectedKey={selectedId}
          onSelect={onSelect}
          className="min-h-0 flex-1"
          renderItem={(provider, { selected }) => {
            const config = configByName.get(provider.providerType);
            const model = provider.config?.model_name;
            return (
              <MasterListItem
                selected={selected}
                title={provider.name}
                badge={<ProviderBadge capability={provider.modelType} />}
                meta={
                  <>
                    <div className="flex items-center gap-1">
                      <Badge tone="neutral">
                        {config?.label ?? provider.providerType}
                      </Badge>
                      {config && (
                        <span className="font-mono text-[10px] text-ink-muted">
                          {config.type}
                        </span>
                      )}
                    </div>
                    {model && (
                      <p
                        className="truncate font-mono text-[10px] text-ink-muted"
                        title={String(model)}
                      >
                        {String(model)}
                      </p>
                    )}
                  </>
                }
              />
            );
          }}
        />
      )}
      <Pagination
        total={total}
        limit={limit}
        offset={offset}
        onOffsetChange={onOffsetChange}
        onLimitChange={onLimitChange}
        itemLabel="provider"
        loading={loading}
      />
    </div>
  );
};

const FilterChip: React.FC<{
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}> = ({ active, onClick, children }) => (
  <button
    type="button"
    onClick={onClick}
    aria-pressed={active}
    className={cx(
      "cursor-pointer rounded-xs border px-1.5 py-px text-[10px] transition-colors duration-150",
      active
        ? "border-accent/40 bg-accent/10 text-accent"
        : "border-line text-ink-muted hover:border-line-strong hover:text-ink-dim"
    )}
  >
    {children}
  </button>
);

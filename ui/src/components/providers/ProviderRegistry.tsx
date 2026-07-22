import React from "react";
import { Boxes, Plus } from "lucide-react";
import { Provider, ProviderTypeConfig } from "./types";
import {
  Badge,
  Button,
  EmptyState,
  PanelHeader,
  ProviderBadge,
  SearchInput,
  SkeletonRows,
  cx,
} from "../ui";

// Runtime facet. Mirrors `ProviderTypeConfig.type` from the API — `builtin`
// providers run in-process, `remote` ones talk to an HTTP endpoint.
type RuntimeFilter = "all" | "builtin" | "remote";

interface ProviderRegistryProps {
  providers: Provider[];
  providerConfigs: ProviderTypeConfig[];
  selectedId: string | null;
  onSelect: (provider: Provider) => void;
  onCreateNew: () => void;
  // True while the "new provider" draft is the active detail view.
  creating: boolean;
  loading: boolean;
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
}) => {
  const [query, setQuery] = React.useState("");
  const [capability, setCapability] = React.useState<string>("all");
  const [runtime, setRuntime] = React.useState<RuntimeFilter>("all");

  const configByName = React.useMemo(
    () => new Map(providerConfigs.map((c) => [c.name, c])),
    [providerConfigs]
  );

  // Only offer capability filters that some configured provider actually has.
  const capabilities = React.useMemo(
    () => Array.from(new Set(providers.map((p) => p.modelType))).sort(),
    [providers]
  );

  const filtered = React.useMemo(() => {
    const q = query.trim().toLowerCase();
    return providers.filter((provider) => {
      const config = configByName.get(provider.providerType);
      if (capability !== "all" && provider.modelType !== capability) {
        return false;
      }
      if (runtime !== "all" && config?.type !== runtime) return false;
      if (!q) return true;
      // Search the name, the provider type and the configured model, which
      // is what an engineer actually remembers a provider by.
      const model = String(provider.config?.model_name ?? "");
      return (
        provider.name.toLowerCase().includes(q) ||
        provider.providerType.toLowerCase().includes(q) ||
        model.toLowerCase().includes(q)
      );
    });
  }, [providers, query, capability, runtime, configByName]);

  return (
    <div className="flex min-h-0 flex-col">
      <PanelHeader
        title="Registry"
        description={`${providers.length} configured`}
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
          onValueChange={setQuery}
          placeholder="Filter by name, type or model…"
          aria-label="Filter providers"
        />
        <div className="flex flex-wrap gap-1">
          <FilterChip
            active={capability === "all" && runtime === "all"}
            onClick={() => {
              setCapability("all");
              setRuntime("all");
            }}
          >
            All
          </FilterChip>
          {capabilities.map((cap) => (
            <FilterChip
              key={cap}
              active={capability === cap}
              onClick={() =>
                setCapability((c) => (c === cap ? "all" : cap))
              }
            >
              {cap}
            </FilterChip>
          ))}
          {(["builtin", "remote"] as const).map((rt) => (
            <FilterChip
              key={rt}
              active={runtime === rt}
              onClick={() => setRuntime((r) => (r === rt ? "all" : rt))}
            >
              {rt}
            </FilterChip>
          ))}
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        {loading ? (
          <SkeletonRows rows={6} />
        ) : providers.length === 0 ? (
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
        ) : filtered.length === 0 ? (
          <EmptyState
            title="No providers match these filters"
            size="inline"
            action={
              <Button
                size="sm"
                onClick={() => {
                  setQuery("");
                  setCapability("all");
                  setRuntime("all");
                }}
              >
                Clear filters
              </Button>
            }
          />
        ) : (
          <ul>
            {filtered.map((provider) => {
              const config = configByName.get(provider.providerType);
              const selected = provider.id === selectedId;
              const model = provider.config?.model_name;
              return (
                <li key={provider.id}>
                  <button
                    type="button"
                    onClick={() => onSelect(provider)}
                    aria-current={selected}
                    className={cx(
                      "relative w-full cursor-pointer border-b border-line/60 px-2.5 py-2 text-left",
                      "transition-colors duration-150",
                      selected
                        ? "bg-accent/10"
                        : "hover:bg-surface-raised"
                    )}
                  >
                    {/* Accent rail marks the active record. */}
                    <span
                      aria-hidden
                      className={cx(
                        "absolute inset-y-0 left-0 w-0.5",
                        selected ? "bg-accent/60" : "bg-transparent"
                      )}
                    />
                    <div className="flex items-center gap-1.5">
                      <span
                        className={cx(
                          "truncate text-[12px] font-medium",
                          selected ? "text-ink" : "text-ink-dim"
                        )}
                      >
                        {provider.name}
                      </span>
                      <ProviderBadge capability={provider.modelType} />
                    </div>
                    <div className="mt-1 flex items-center gap-1">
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
                        className="mt-1 truncate font-mono text-[10px] text-ink-muted"
                        title={String(model)}
                      >
                        {String(model)}
                      </p>
                    )}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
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

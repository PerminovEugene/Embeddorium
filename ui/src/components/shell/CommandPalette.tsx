import React from "react";
import { useNavigate } from "react-router-dom";
import { CornerDownLeft, Search } from "lucide-react";
import { fetchDatasets } from "../../api/datasets";
import { fetchProviders } from "../../api/providers";
import { fetchIngestionPipelines } from "../../api/ingestionPipelines";
import { NAV_ITEMS } from "./navigation";
import { cx } from "../ui";

interface Command {
  id: string;
  label: string;
  // Where this command sends the user.
  to: string;
  // Group heading in the result list.
  group: string;
  hint?: string;
}

interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
}

/**
 * ⌘K navigator.
 *
 * Searches the app's own routes plus the named entities the API already
 * exposes (datasets, providers, pipelines). Entities are fetched once when the
 * palette first opens and reused for the session — there is no server-side
 * search endpoint to query per keystroke, so filtering happens client-side
 * over that snapshot.
 */
export const CommandPalette: React.FC<CommandPaletteProps> = ({
  open,
  onClose,
}) => {
  const navigate = useNavigate();
  const [query, setQuery] = React.useState("");
  const [active, setActive] = React.useState(0);
  const [entities, setEntities] = React.useState<Command[]>([]);
  const [loaded, setLoaded] = React.useState(false);
  const inputRef = React.useRef<HTMLInputElement>(null);

  const routeCommands = React.useMemo<Command[]>(
    () =>
      NAV_ITEMS.map((item) => ({
        id: `nav:${item.to}`,
        label: item.label,
        to: item.to,
        group: "Navigate",
        hint: item.hint,
      })),
    []
  );

  // Load the searchable entities the first time the palette is opened, so the
  // app start-up doesn't pay for data the user may never search.
  React.useEffect(() => {
    if (!open || loaded) return;
    let active = true;
    setLoaded(true);
    void Promise.allSettled([
      fetchDatasets(),
      fetchProviders(),
      fetchIngestionPipelines(),
    ]).then(([datasets, providers, pipelines]) => {
      if (!active) return;
      const next: Command[] = [];
      if (datasets.status === "fulfilled") {
        for (const d of datasets.value) {
          next.push({
            id: `dataset:${d.id}`,
            label: d.name,
            to: "/datasets",
            group: "Datasets",
          });
        }
      }
      if (providers.status === "fulfilled") {
        for (const p of providers.value) {
          next.push({
            id: `provider:${p.id}`,
            label: p.name,
            to: `/providers?provider=${p.id}`,
            group: "Providers",
            hint: `${p.providerType} · ${p.modelType}`,
          });
        }
      }
      if (pipelines.status === "fulfilled") {
        for (const p of pipelines.value) {
          next.push({
            id: `pipeline:${p.id}`,
            label: p.name,
            to: "/ingestion-pipelines",
            group: "Pipelines",
          });
        }
      }
      setEntities(next);
    });
    return () => {
      active = false;
    };
  }, [open, loaded]);

  // Reset the query each time the palette opens.
  React.useEffect(() => {
    if (open) {
      setQuery("");
      setActive(0);
      inputRef.current?.focus();
    }
  }, [open]);

  const results = React.useMemo(() => {
    const all = [...routeCommands, ...entities];
    const q = query.trim().toLowerCase();
    if (!q) return all.slice(0, 12);
    return all
      .filter(
        (c) =>
          c.label.toLowerCase().includes(q) ||
          c.hint?.toLowerCase().includes(q)
      )
      .slice(0, 12);
  }, [query, routeCommands, entities]);

  // Keep the highlighted row inside the result set as it shrinks.
  React.useEffect(() => setActive(0), [query]);

  if (!open) return null;

  const run = (command: Command) => {
    navigate(command.to);
    onClose();
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      onClose();
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((i) => (results.length ? (i + 1) % results.length : 0));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((i) =>
        results.length ? (i - 1 + results.length) % results.length : 0
      );
    } else if (e.key === "Enter" && results[active]) {
      e.preventDefault();
      run(results[active]);
    }
  };

  // Group headings are emitted whenever the group changes down the list.
  let lastGroup = "";

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-surface-app/80 p-4 pt-[12vh]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Command palette"
        className="w-full max-w-lg overflow-hidden rounded-md border border-line bg-surface-panel"
      >
        <div className="flex items-center gap-2 border-b border-line px-3">
          <Search aria-hidden size={13} className="shrink-0 text-ink-muted" />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={onKeyDown}
            placeholder="Go to page, dataset, provider or pipeline…"
            aria-label="Search commands"
            className="h-9 flex-1 bg-transparent text-[12px] text-ink placeholder:text-ink-muted focus:outline-none"
          />
          <kbd className="shrink-0 rounded-xs border border-line px-1 text-[10px] text-ink-muted">
            esc
          </kbd>
        </div>

        <ul role="listbox" className="max-h-80 overflow-y-auto py-1">
          {results.length === 0 && (
            <li className="px-3 py-6 text-center text-[12px] text-ink-muted">
              No matches for “{query}”.
            </li>
          )}
          {results.map((command, index) => {
            const heading = command.group !== lastGroup ? command.group : null;
            lastGroup = command.group;
            return (
              <React.Fragment key={command.id}>
                {heading && (
                  <li
                    aria-hidden
                    className="px-3 pt-2 pb-1 text-[10px] font-semibold tracking-[0.08em] text-ink-muted uppercase"
                  >
                    {heading}
                  </li>
                )}
                <li role="option" aria-selected={index === active}>
                  <button
                    type="button"
                    onMouseEnter={() => setActive(index)}
                    onClick={() => run(command)}
                    className={cx(
                      "flex w-full cursor-pointer items-center gap-2 px-3 py-1.5 text-left",
                      "transition-colors duration-150",
                      index === active ? "bg-accent/10" : "hover:bg-surface-raised"
                    )}
                  >
                    <span className="min-w-0 flex-1 truncate text-[12px] text-ink">
                      {command.label}
                    </span>
                    {command.hint && (
                      <span className="hidden truncate font-mono text-[10px] text-ink-muted sm:block">
                        {command.hint}
                      </span>
                    )}
                    {index === active && (
                      <CornerDownLeft
                        aria-hidden
                        size={11}
                        className="shrink-0 text-accent"
                      />
                    )}
                  </button>
                </li>
              </React.Fragment>
            );
          })}
        </ul>
      </div>
    </div>
  );
};

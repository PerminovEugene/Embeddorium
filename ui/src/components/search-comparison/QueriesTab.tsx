import { useCallback, useState } from "react";
import { Library, Trash2, X } from "lucide-react";
import {
  SearchQuery,
  createSearchQuery,
  deleteSearchQuery,
  fetchSearchQueries,
  updateSearchQuery,
} from "../../api/evaluation";
import { PageQuery } from "../../api/pagination";
import { usePagedResource } from "../../hooks/usePagedResource";
import { templateArity } from "../../utils/helpers";
import {
  Badge,
  Button,
  ConfirmDialog,
  DataTable,
  EmptyState,
  ErrorBanner,
  Field,
  IconButton,
  Pagination,
  Panel,
  PanelBody,
  PanelHeader,
  SearchInput,
  TextInput,
  Toolbar,
  Textarea,
} from "../ui";
import type { Column } from "../ui";

// Format an ISO datetime string for display; returns "—" for null/undefined.
function formatDateTime(dt: string | null | undefined): string {
  if (!dt) return "—";
  return new Date(dt).toLocaleString();
}

interface QueriesTabProps {
  // Refresh the page-owned query *picker* after a create/edit/delete. The
  // table's own rows are reloaded from the server by this component.
  onChanged: () => void;
}

/**
 * The saved Search Query library: create, edit and delete reusable queries.
 *
 * A Search Query is an information need independent of any one execution, so
 * the queries curated here are the same ones the Search form can pick from and
 * the Evaluation builder reuses. The create form mirrors the home-page
 * candidate inputs — a text area plus an optional label — so entering a query
 * feels identical wherever it happens.
 */
const QueriesTab: React.FC<QueriesTabProps> = ({ onChanged }) => {
  const fetchPage = useCallback(
    (query: PageQuery, signal: AbortSignal) =>
      fetchSearchQueries(query, true, signal),
    [],
  );

  const {
    items: queries,
    total,
    loading,
    error,
    query: filter,
    setQuery: setFilter,
    sort,
    dir,
    toggleSort,
    limit,
    setLimit,
    offset,
    setOffset,
    reload,
  } = usePagedResource<SearchQuery>({
    fetchPage,
    initialSort: "createdAt",
    errorMessage: "Failed to load saved queries",
  });

  // A create/edit/delete changes both this table and the page's picker.
  const refresh = useCallback(() => {
    reload();
    onChanged();
  }, [reload, onChanged]);

  const [text, setText] = useState("");
  const [label, setLabel] = useState("");
  // The query currently being edited (its row values populate the form), or
  // null when the form creates a new query.
  const [editing, setEditing] = useState<SearchQuery | null>(null);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  // How many values a variable group must supply for the text being edited.
  const arity = templateArity(text);

  const [pendingDelete, setPendingDelete] = useState<SearchQuery | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const resetForm = () => {
    setEditing(null);
    setText("");
    setLabel("");
    setFormError(null);
  };

  const beginEdit = (query: SearchQuery) => {
    setEditing(query);
    setText(query.text);
    setLabel(query.label ?? "");
    setFormError(null);
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = text.trim();
    if (!trimmed) return;
    setSaving(true);
    setFormError(null);
    try {
      const cleanLabel = label.trim() || null;
      if (editing) {
        await updateSearchQuery(editing.id, trimmed, cleanLabel);
      } else {
        await createSearchQuery(trimmed, cleanLabel);
      }
      resetForm();
      refresh();
    } catch (err) {
      setFormError(
        err instanceof Error ? err.message : "Failed to save query",
      );
    } finally {
      setSaving(false);
    }
  };

  const confirmDelete = async () => {
    if (!pendingDelete) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      await deleteSearchQuery(pendingDelete.id);
      // Drop the form back to create mode if the query it was editing is gone.
      if (editing?.id === pendingDelete.id) resetForm();
      setPendingDelete(null);
      refresh();
    } catch (err) {
      setDeleteError(
        err instanceof Error ? err.message : "Failed to delete query",
      );
    } finally {
      setDeleting(false);
    }
  };

  const columns: Column<SearchQuery>[] = [
    {
      key: "label",
      header: "Label",
      width: "14rem",
      sortKey: "label",
      render: (q) =>
        q.label ? (
          <span className="block truncate font-medium text-ink" title={q.label}>
            {q.label}
          </span>
        ) : (
          <span className="text-ink-muted">—</span>
        ),
    },
    {
      key: "text",
      header: "Query",
      sortKey: "text",
      render: (q) => {
        const arity = templateArity(q.text);
        return (
          <span className="flex min-w-0 items-center gap-1.5">
            <span className="min-w-0 truncate text-ink" title={q.text}>
              {q.text}
            </span>
            {/* A template is not directly runnable — it needs a variable group —
                so it has to be distinguishable in the library at a glance. */}
            {arity > 0 && (
              <Badge
                tone="accent"
                title={`Template: needs a variable group with ${arity} value${arity === 1 ? "" : "s"}`}
              >
                {arity} var{arity === 1 ? "" : "s"}
              </Badge>
            )}
          </span>
        );
      },
    },
    {
      key: "created",
      header: "Created",
      align: "right",
      secondary: true,
      sortKey: "createdAt",
      render: (q) => (
        <span className="whitespace-nowrap">{formatDateTime(q.createdAt)}</span>
      ),
    },
    {
      key: "actions",
      header: "",
      width: "3rem",
      align: "right",
      render: (q) => (
        <IconButton
          label="Delete query"
          variant="danger"
          size="sm"
          icon={<Trash2 size={12} />}
          onClick={(e) => {
            e.stopPropagation();
            setDeleteError(null);
            setPendingDelete(q);
          }}
        />
      ),
    },
  ];

  return (
    <div className="flex flex-col gap-3">
      <Panel>
        <PanelHeader
          title={editing ? "Edit query" : "New query"}
          description={
            editing
              ? "Renaming or rewording a query never changes past search history."
              : "Save an information need so you can reuse it across searches and evaluations."
          }
          actions={
            editing ? (
              <Button icon={<X size={12} />} onClick={resetForm}>
                Cancel
              </Button>
            ) : undefined
          }
        />
        <PanelBody>
          <form onSubmit={submit} className="flex flex-col gap-3">
            {formError && <ErrorBanner message={formError} />}
            <Field
              label="Query text"
              htmlFor="query-text"
              required
              description={
                arity > 0 ? (
                  <span className="text-accent">
                    Template — runs once per variable group, which must supply{" "}
                    {arity} value{arity === 1 ? "" : "s"}.
                  </span>
                ) : (
                  <>
                    Use {`{{0}}`}, {`{{1}}`} … to leave positions for a variable
                    group to fill.
                  </>
                )
              }
            >
              <Textarea
                id="query-text"
                rows={2}
                value={text}
                onChange={(e) => setText(e.target.value)}
                placeholder="Enter a query, e.g. “1 {{0}} {{1}}”"
              />
            </Field>
            <Field
              label="Label"
              htmlFor="query-label"
              description="Optional name shown instead of the text, e.g. “pricing questions”."
            >
              <TextInput
                id="query-label"
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                placeholder="Optional label"
              />
            </Field>
            <div className="flex justify-end">
              <Button
                type="submit"
                variant="primary"
                loading={saving}
                disabled={!text.trim()}
              >
                {editing ? "Save changes" : "Add query"}
              </Button>
            </div>
          </form>
        </PanelBody>
      </Panel>

      <Panel>
        <PanelHeader
          title="Saved queries"
          description={
            total > 0
              ? `${total} saved quer${total === 1 ? "y" : "ies"}`
              : undefined
          }
        />
        <Toolbar>
          <SearchInput
            value={filter}
            onValueChange={setFilter}
            placeholder="Filter by query text or label…"
            className="min-w-64 flex-1"
          />
        </Toolbar>
        <PanelBody padding="none">
          <DataTable
            columns={columns}
            rows={queries}
            getRowKey={(q) => q.id}
            loading={loading}
            error={error}
            onRetry={reload}
            onRowClick={beginEdit}
            selectedKey={editing?.id ?? null}
            sortKey={sort}
            sortDir={dir}
            onSortChange={toggleSort}
            empty={
              <EmptyState
                icon={<Library size={18} />}
                title={
                  filter.trim() ? "No matching queries" : "No saved queries yet"
                }
                description={
                  filter.trim()
                    ? "Try a different filter."
                    : "Add a query above to start building a reusable library."
                }
              />
            }
            footer={
              <Pagination
                total={total}
                limit={limit}
                offset={offset}
                onOffsetChange={setOffset}
                onLimitChange={setLimit}
                itemLabel="query"
                loading={loading}
              />
            }
          />
        </PanelBody>
      </Panel>

      <ConfirmDialog
        open={pendingDelete !== null}
        title="Delete query"
        message={
          pendingDelete ? (
            <>
              Delete the saved query{" "}
              <span className="text-ink">
                “{pendingDelete.label ?? pendingDelete.text}”?
              </span>{" "}
              Past search history keeps its own text snapshot and is unaffected.
            </>
          ) : (
            ""
          )
        }
        confirmLabel="Delete"
        busy={deleting}
        error={deleteError}
        onConfirm={confirmDelete}
        onCancel={() => {
          setPendingDelete(null);
          setDeleteError(null);
        }}
      />
    </div>
  );
};

export default QueriesTab;

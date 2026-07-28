import { useCallback, useState } from "react";
import { Braces, Plus, Trash2, X } from "lucide-react";
import {
  VariableGroup,
  createVariableGroup,
  deleteVariableGroup,
  fetchVariableGroups,
  updateVariableGroup,
} from "../../api/variableGroups";
import { PageQuery } from "../../api/pagination";
import { usePagedResource } from "../../hooks/usePagedResource";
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
} from "../ui";
import type { Column } from "../ui";

// Format an ISO datetime string for display; returns "—" for null/undefined.
function formatDateTime(dt: string | null | undefined): string {
  if (!dt) return "—";
  return new Date(dt).toLocaleString();
}

// One editable row in the form. The id is local only — the server stores a
// plain positional string array — but React needs a stable key that survives a
// value being typed into, or every keystroke would remount the input.
interface ValueRow {
  id: string;
  value: string;
}

const newRow = (value = ""): ValueRow => ({ id: crypto.randomUUID(), value });

interface VariablesTabProps {
  // Refresh the page-owned group *picker* after a create/edit/delete. The
  // table's own rows are reloaded from the server by this component.
  onChanged: () => void;
}

/**
 * The saved variable-group library: create, edit and delete reusable groups.
 *
 * A variable group is a named, positional set of values — values[0] fills
 * {{0}}, values[1] fills {{1}}, … — so a substitution set can be curated once
 * here and then pulled into any search. Mirrors the Queries tab deliberately:
 * both are libraries of reusable search inputs, so they are edited the same way.
 */
const VariablesTab: React.FC<VariablesTabProps> = ({ onChanged }) => {
  const fetchPage = useCallback(
    (query: PageQuery, signal: AbortSignal) =>
      fetchVariableGroups(query, signal),
    [],
  );

  const {
    items: groups,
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
  } = usePagedResource<VariableGroup>({
    fetchPage,
    initialSort: "createdAt",
    errorMessage: "Failed to load variable groups",
  });

  // A create/edit/delete changes both this table and the page's picker.
  const refresh = useCallback(() => {
    reload();
    onChanged();
  }, [reload, onChanged]);

  const [name, setName] = useState("");
  const [values, setValues] = useState<ValueRow[]>([newRow()]);
  // The group currently being edited (its row values populate the form), or
  // null when the form creates a new group.
  const [editing, setEditing] = useState<VariableGroup | null>(null);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [pendingDelete, setPendingDelete] = useState<VariableGroup | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const resetForm = () => {
    setEditing(null);
    setName("");
    setValues([newRow()]);
    setFormError(null);
  };

  const beginEdit = (group: VariableGroup) => {
    setEditing(group);
    setName(group.name);
    // A group with no values still gets one blank slot to type into.
    setValues(
      group.values.length ? group.values.map((v) => newRow(v)) : [newRow()],
    );
    setFormError(null);
  };

  const updateValue = (id: string, value: string) =>
    setValues((prev) => prev.map((r) => (r.id === id ? { ...r, value } : r)));

  const removeValue = (id: string) =>
    setValues((prev) => prev.filter((r) => r.id !== id));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedName = name.trim();
    if (!trimmedName) return;
    // Trailing blank rows are an artifact of editing, not a value the group
    // means to supply; a blank in the middle is kept, since dropping it would
    // silently shift every later value into a different placeholder.
    const payload = values.map((r) => r.value);
    while (payload.length > 0 && payload[payload.length - 1].trim() === "") {
      payload.pop();
    }
    setSaving(true);
    setFormError(null);
    try {
      if (editing) {
        await updateVariableGroup(editing.id, trimmedName, payload);
      } else {
        await createVariableGroup(trimmedName, payload);
      }
      resetForm();
      refresh();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "Failed to save group");
    } finally {
      setSaving(false);
    }
  };

  const confirmDelete = async () => {
    if (!pendingDelete) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      await deleteVariableGroup(pendingDelete.id);
      // Drop the form back to create mode if the group it was editing is gone.
      if (editing?.id === pendingDelete.id) resetForm();
      setPendingDelete(null);
      refresh();
    } catch (err) {
      setDeleteError(
        err instanceof Error ? err.message : "Failed to delete group",
      );
    } finally {
      setDeleting(false);
    }
  };

  const columns: Column<VariableGroup>[] = [
    {
      key: "name",
      header: "Name",
      width: "14rem",
      sortKey: "name",
      render: (g) => (
        <span className="block truncate font-medium text-ink" title={g.name}>
          {g.name}
        </span>
      ),
    },
    {
      key: "values",
      header: "Values",
      render: (g) =>
        g.values.length === 0 ? (
          <span className="text-ink-muted">—</span>
        ) : (
          <span className="flex min-w-0 flex-wrap items-center gap-1">
            {g.values.map((value, index) => (
              <span
                key={index}
                className="inline-flex items-center gap-1 rounded-sm border border-line bg-surface-input px-1.5 py-0.5 text-[11px]"
                title={`Fills {{${index}}}`}
              >
                <code className="text-ink-muted">{`{{${index}}}`}</code>
                <span className="max-w-40 truncate text-ink">
                  {value || <span className="text-ink-muted">empty</span>}
                </span>
              </span>
            ))}
          </span>
        ),
    },
    {
      key: "size",
      header: "Size",
      width: "5rem",
      align: "right",
      render: (g) => (
        <Badge
          tone="accent"
          title={`Fills templates that use up to {{${Math.max(g.values.length - 1, 0)}}}`}
        >
          {g.values.length} var{g.values.length === 1 ? "" : "s"}
        </Badge>
      ),
    },
    {
      key: "created",
      header: "Created",
      align: "right",
      secondary: true,
      sortKey: "createdAt",
      render: (g) => (
        <span className="whitespace-nowrap">{formatDateTime(g.createdAt)}</span>
      ),
    },
    {
      key: "actions",
      header: "",
      width: "3rem",
      align: "right",
      render: (g) => (
        <IconButton
          label="Delete variable group"
          variant="danger"
          size="sm"
          icon={<Trash2 size={12} />}
          onClick={(e) => {
            e.stopPropagation();
            setDeleteError(null);
            setPendingDelete(g);
          }}
        />
      ),
    },
  ];

  return (
    <div className="flex flex-col gap-3">
      <Panel>
        <PanelHeader
          title={editing ? "Edit variable group" : "New variable group"}
          description={
            editing
              ? "Editing a group never changes past search history, which keeps its own snapshot."
              : "Save a set of positional values so query templates can be expanded with it."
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
              label="Name"
              htmlFor="group-name"
              required
              description="How the group is listed when adding it to a search, e.g. “book reviews”."
            >
              <TextInput
                id="group-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Group name"
              />
            </Field>

            <Field
              label="Values"
              description="Positional — the first value fills {{0}}, the second {{1}}, and so on."
            >
              <div className="flex flex-col gap-1.5">
                {values.map((row, index) => (
                  <div key={row.id} className="flex items-center gap-1.5">
                    <code
                      className="w-12 shrink-0 text-center text-[11px] text-ink-muted"
                      title={`Fills {{${index}}} in every query`}
                    >
                      {`{{${index}}}`}
                    </code>
                    <TextInput
                      value={row.value}
                      onChange={(e) => updateValue(row.id, e.target.value)}
                      placeholder="Value"
                      aria-label={`Value for placeholder ${index}`}
                    />
                    <IconButton
                      label={`Remove value ${index}`}
                      variant="ghost"
                      size="sm"
                      icon={<Trash2 size={12} />}
                      disabled={values.length === 1}
                      onClick={() => removeValue(row.id)}
                    />
                  </div>
                ))}
                <div>
                  <Button
                    size="sm"
                    icon={<Plus size={12} />}
                    onClick={() => setValues((prev) => [...prev, newRow()])}
                  >
                    Add value
                  </Button>
                </div>
              </div>
            </Field>

            <div className="flex justify-end">
              <Button
                type="submit"
                variant="primary"
                loading={saving}
                disabled={!name.trim()}
              >
                {editing ? "Save changes" : "Add group"}
              </Button>
            </div>
          </form>
        </PanelBody>
      </Panel>

      <Panel>
        <PanelHeader
          title="Saved variable groups"
          description={
            total > 0
              ? `${total} saved group${total === 1 ? "" : "s"}`
              : undefined
          }
        />
        <Toolbar>
          <SearchInput
            value={filter}
            onValueChange={setFilter}
            placeholder="Filter by group name…"
            className="min-w-64 flex-1"
          />
        </Toolbar>
        <PanelBody padding="none">
          <DataTable
            columns={columns}
            rows={groups}
            getRowKey={(g) => g.id}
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
                icon={<Braces size={18} />}
                title={
                  filter.trim()
                    ? "No matching variable groups"
                    : "No saved variable groups yet"
                }
                description={
                  filter.trim()
                    ? "Try a different filter."
                    : "Add a group above, then pull it into a search from the Variable groups section."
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
                itemLabel="group"
                loading={loading}
              />
            }
          />
        </PanelBody>
      </Panel>

      <ConfirmDialog
        open={pendingDelete !== null}
        title="Delete variable group"
        message={
          pendingDelete ? (
            <>
              Delete the variable group{" "}
              <span className="text-ink">“{pendingDelete.name}”?</span> Searches
              already added to the form keep their values; past search history is
              unaffected.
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

export default VariablesTab;

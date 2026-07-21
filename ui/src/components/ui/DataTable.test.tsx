import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { DataTable, Column } from "./DataTable";

interface Row {
  id: string;
  name: string;
  score: number | null;
}

const rows: Row[] = [
  { id: "b", name: "beta", score: 2 },
  { id: "a", name: "alpha", score: 10 },
  { id: "c", name: "gamma", score: null },
];

const columns: Column<Row>[] = [
  {
    key: "name",
    header: "Name",
    render: (r) => r.name,
    sortValue: (r) => r.name,
  },
  {
    key: "score",
    header: "Score",
    render: (r) => r.score ?? "—",
    sortValue: (r) => r.score,
  },
];

const bodyNames = () =>
  screen
    .getAllByRole("row")
    // Drop the header row.
    .slice(1)
    .map((row) => within(row).getAllByRole("cell")[0].textContent);

describe("DataTable", () => {
  it("renders rows unsorted when no initial sort is given", () => {
    render(<DataTable columns={columns} rows={rows} getRowKey={(r) => r.id} />);
    expect(bodyNames()).toEqual(["beta", "alpha", "gamma"]);
  });

  it("sorts by the initial sort column", () => {
    render(
      <DataTable
        columns={columns}
        rows={rows}
        getRowKey={(r) => r.id}
        initialSortKey="name"
      />
    );
    expect(bodyNames()).toEqual(["alpha", "beta", "gamma"]);
  });

  it("toggles sort direction when a header is clicked twice", async () => {
    const user = userEvent.setup();
    render(<DataTable columns={columns} rows={rows} getRowKey={(r) => r.id} />);

    await user.click(screen.getByRole("button", { name: /Name/ }));
    expect(bodyNames()).toEqual(["alpha", "beta", "gamma"]);

    await user.click(screen.getByRole("button", { name: /Name/ }));
    expect(bodyNames()).toEqual(["gamma", "beta", "alpha"]);
  });

  it("keeps rows with no value last in both sort directions", async () => {
    const user = userEvent.setup();
    render(<DataTable columns={columns} rows={rows} getRowKey={(r) => r.id} />);

    // `gamma` has a null score and must not float to the top when the
    // direction flips — otherwise reversing the sort shows a screen of blanks.
    await user.click(screen.getByRole("button", { name: /Score/ }));
    expect(bodyNames()).toEqual(["beta", "alpha", "gamma"]);

    await user.click(screen.getByRole("button", { name: /Score/ }));
    expect(bodyNames()).toEqual(["alpha", "beta", "gamma"]);
  });

  it("does not mutate the caller's array", async () => {
    const user = userEvent.setup();
    const original = [...rows];
    render(<DataTable columns={columns} rows={rows} getRowKey={(r) => r.id} />);
    await user.click(screen.getByRole("button", { name: /Name/ }));
    expect(rows).toEqual(original);
  });

  it("exposes sort state to assistive tech", async () => {
    const user = userEvent.setup();
    render(<DataTable columns={columns} rows={rows} getRowKey={(r) => r.id} />);
    const header = screen.getByRole("columnheader", { name: /Name/ });
    expect(header).toHaveAttribute("aria-sort", "none");
    await user.click(screen.getByRole("button", { name: /Name/ }));
    expect(header).toHaveAttribute("aria-sort", "ascending");
  });

  it("shows the error state instead of rows when loading failed", () => {
    render(
      <DataTable
        columns={columns}
        rows={rows}
        getRowKey={(r) => r.id}
        error="boom"
      />
    );
    expect(screen.getByRole("alert")).toHaveTextContent("boom");
    expect(screen.queryByText("alpha")).not.toBeInTheDocument();
  });

  it("shows the empty state when there are no rows", () => {
    render(<DataTable columns={columns} rows={[]} getRowKey={(r) => r.id} />);
    expect(screen.getByText("No rows")).toBeInTheDocument();
  });

  it("makes clickable rows keyboard focusable and activatable", async () => {
    const user = userEvent.setup();
    const onRowClick = vi.fn();
    render(
      <DataTable
        columns={columns}
        rows={rows}
        getRowKey={(r) => r.id}
        onRowClick={onRowClick}
      />
    );

    // Tab order reaches the sortable header buttons first, so focus the row
    // directly — what matters is that the row itself is focusable and
    // responds to Enter and Space rather than being mouse-only.
    const firstRow = screen.getAllByRole("row")[1];
    firstRow.focus();
    expect(firstRow).toHaveFocus();

    await user.keyboard("{Enter}");
    expect(onRowClick).toHaveBeenCalledWith(rows[0]);

    await user.keyboard(" ");
    expect(onRowClick).toHaveBeenCalledTimes(2);
  });

  it("leaves rows out of the tab order when they are not clickable", () => {
    render(<DataTable columns={columns} rows={rows} getRowKey={(r) => r.id} />);
    expect(screen.getAllByRole("row")[1]).not.toHaveAttribute("tabindex");
  });
});

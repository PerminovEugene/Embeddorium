import { describe, expect, it, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import { Page, PageQuery } from "../api/pagination";
import { usePagedResource } from "./usePagedResource";

interface Row {
  id: string;
}

const page = (items: Row[], total: number, query: PageQuery): Page<Row> => ({
  items,
  total,
  limit: query.limit ?? 50,
  offset: query.offset ?? 0,
});

/** The most recent recorded query. (Array.prototype.at is outside this lib target.) */
const last = <T,>(items: T[]): T => items[items.length - 1];

/** Records every query it is called with, so the request contract is testable. */
function recorder(total = 200) {
  const calls: PageQuery[] = [];
  const fetchPage = vi.fn(async (query: PageQuery) => {
    calls.push(query);
    return page([{ id: `row-${query.offset ?? 0}` }], total, query);
  });
  return { calls, fetchPage };
}

describe("usePagedResource", () => {
  it("requests the first page and exposes the server's total", async () => {
    const { fetchPage } = recorder(200);
    const { result } = renderHook(() => usePagedResource<Row>({ fetchPage }));

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.total).toBe(200);
    expect(result.current.items).toHaveLength(1);
  });

  it("sends the paging window on the wire", async () => {
    const { calls, fetchPage } = recorder();
    const { result } = renderHook(() =>
      usePagedResource<Row>({ fetchPage, pageSize: 25 }),
    );
    await waitFor(() => expect(result.current.loading).toBe(false));

    act(() => result.current.setOffset(75));
    await waitFor(() => expect(last(calls).offset).toBe(75));
    expect(last(calls).limit).toBe(25);
  });

  it("returns to the first page when the filter changes", async () => {
    const { calls, fetchPage } = recorder();
    const { result } = renderHook(() =>
      usePagedResource<Row>({ fetchPage, debounceMs: 0 }),
    );
    await waitFor(() => expect(result.current.loading).toBe(false));

    act(() => result.current.setOffset(100));
    await waitFor(() => expect(last(calls).offset).toBe(100));

    // Staying on page 3 of a result set that just shrank looks like data loss.
    act(() => result.current.setQuery("needle"));
    await waitFor(() => expect(last(calls).q).toBe("needle"));
    expect(last(calls).offset).toBe(0);
  });

  it("returns to the first page when the page size changes", async () => {
    const { calls, fetchPage } = recorder();
    const { result } = renderHook(() => usePagedResource<Row>({ fetchPage }));
    await waitFor(() => expect(result.current.loading).toBe(false));

    act(() => result.current.setOffset(100));
    await waitFor(() => expect(last(calls).offset).toBe(100));

    act(() => result.current.setLimit(100));
    await waitFor(() => expect(last(calls).limit).toBe(100));
    expect(last(calls).offset).toBe(0);
  });

  it("debounces the filter into a single request", async () => {
    const { calls, fetchPage } = recorder();
    const { result } = renderHook(() =>
      usePagedResource<Row>({ fetchPage, debounceMs: 50 }),
    );
    await waitFor(() => expect(result.current.loading).toBe(false));
    const before = calls.length;

    act(() => result.current.setQuery("a"));
    act(() => result.current.setQuery("ab"));
    act(() => result.current.setQuery("abc"));

    await waitFor(() => expect(last(calls).q).toBe("abc"));
    // One request for the settled value, not one per keystroke.
    expect(calls.length - before).toBe(1);
  });

  it("toggles direction when the same sort key is chosen again", async () => {
    const { calls, fetchPage } = recorder();
    const { result } = renderHook(() => usePagedResource<Row>({ fetchPage }));
    await waitFor(() => expect(result.current.loading).toBe(false));

    act(() => result.current.toggleSort("name"));
    await waitFor(() => expect(last(calls).sort).toBe("name"));
    expect(last(calls).dir).toBe("asc");

    act(() => result.current.toggleSort("name"));
    await waitFor(() => expect(last(calls).dir).toBe("desc"));
  });

  it("starts a different sort key ascending", async () => {
    const { calls, fetchPage } = recorder();
    const { result } = renderHook(() => usePagedResource<Row>({ fetchPage }));
    await waitFor(() => expect(result.current.loading).toBe(false));

    act(() => result.current.toggleSort("name"));
    await waitFor(() => expect(last(calls).dir).toBe("asc"));
    act(() => result.current.toggleSort("name"));
    await waitFor(() => expect(last(calls).dir).toBe("desc"));

    act(() => result.current.toggleSort("createdAt"));
    await waitFor(() => expect(last(calls).sort).toBe("createdAt"));
    expect(last(calls).dir).toBe("asc");
  });

  it("pulls the reader back when the result set shrinks past their offset", async () => {
    let total = 200;
    const fetchPage = vi.fn(async (query: PageQuery) =>
      page([{ id: "row" }], total, query),
    );
    const { result } = renderHook(() =>
      usePagedResource<Row>({ fetchPage, pageSize: 50 }),
    );
    await waitFor(() => expect(result.current.loading).toBe(false));

    act(() => result.current.setOffset(150));
    await waitFor(() => expect(result.current.offset).toBe(150));

    // Rows are deleted elsewhere; offset 150 no longer exists.
    total = 60;
    act(() => result.current.reload());
    await waitFor(() => expect(result.current.offset).toBe(50));
  });

  it("keeps the rows on screen during a silent reload", async () => {
    const resolvers: Array<(value: Page<Row>) => void> = [];
    const fetchPage = vi.fn(
      (query: PageQuery) =>
        new Promise<Page<Row>>((resolve) => {
          resolvers.push(resolve);
          void query;
        }),
    );
    const { result } = renderHook(() => usePagedResource<Row>({ fetchPage }));
    await waitFor(() => expect(resolvers).toHaveLength(1));
    await act(async () => {
      resolvers[0]({ items: [{ id: "old" }], total: 1, limit: 50, offset: 0 });
    });

    act(() => result.current.reload({ silent: true }));
    await waitFor(() => expect(resolvers).toHaveLength(2));

    // Mid-flight: no skeleton, and the previous rows are still rendered.
    expect(result.current.loading).toBe(false);
    expect(result.current.items).toEqual([{ id: "old" }]);

    await act(async () => {
      resolvers[1]({ items: [{ id: "new" }], total: 1, limit: 50, offset: 0 });
    });
    expect(result.current.items).toEqual([{ id: "new" }]);
  });

  it("does not silence the request that follows a silent reload", async () => {
    const { fetchPage } = recorder();
    const { result } = renderHook(() => usePagedResource<Row>({ fetchPage }));
    await waitFor(() => expect(result.current.loading).toBe(false));

    act(() => result.current.reload({ silent: true }));
    await waitFor(() => expect(result.current.loading).toBe(false));

    act(() => result.current.setOffset(50));
    expect(result.current.loading).toBe(true);
  });

  it("does not fetch while disabled", async () => {
    const { fetchPage } = recorder();
    const { result } = renderHook(() =>
      usePagedResource<Row>({ fetchPage, enabled: false }),
    );
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(fetchPage).not.toHaveBeenCalled();
    expect(result.current.items).toEqual([]);
  });

  it("surfaces a failure without wiping the error on the next render", async () => {
    const fetchPage = vi.fn(async () => {
      throw new Error("boom");
    });
    const { result } = renderHook(() => usePagedResource<Row>({ fetchPage }));

    await waitFor(() => expect(result.current.error).toBe("boom"));
  });

  it("ignores a stale response that resolves after a newer one", async () => {
    const resolvers: Array<(value: Page<Row>) => void> = [];
    const fetchPage = vi.fn(
      (query: PageQuery) =>
        new Promise<Page<Row>>((resolve) => {
          resolvers.push((value) => resolve(value));
          void query;
        }),
    );
    const { result } = renderHook(() => usePagedResource<Row>({ fetchPage }));
    await waitFor(() => expect(resolvers).toHaveLength(1));

    act(() => result.current.setOffset(50));
    await waitFor(() => expect(resolvers).toHaveLength(2));

    // The newer request answers first, then the stale one lands.
    await act(async () => {
      resolvers[1]({ items: [{ id: "new" }], total: 200, limit: 50, offset: 50 });
    });
    await act(async () => {
      resolvers[0]({ items: [{ id: "old" }], total: 200, limit: 50, offset: 0 });
    });

    expect(result.current.items).toEqual([{ id: "new" }]);
  });
});

import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Pagination } from "./Pagination";

const setup = (props: Partial<React.ComponentProps<typeof Pagination>> = {}) => {
  const onOffsetChange = vi.fn();
  render(
    <Pagination
      total={240}
      limit={50}
      offset={0}
      onOffsetChange={onOffsetChange}
      itemLabel="source"
      {...props}
    />,
  );
  return { onOffsetChange };
};

describe("Pagination", () => {
  it("states the range in rows, using the server's matched total", () => {
    setup({ offset: 50 });
    expect(screen.getByText("51–100 of 240 sources")).toBeInTheDocument();
  });

  it("clamps the last page's range to the total", () => {
    setup({ offset: 200 });
    expect(screen.getByText("201–240 of 240 sources")).toBeInTheDocument();
  });

  it("singularises the item label for a single row", () => {
    // A page-size picker keeps the control on screen even though one row fits.
    setup({ total: 1, onLimitChange: vi.fn() });
    expect(screen.getByText("1–1 of 1 source")).toBeInTheDocument();
  });

  it("reports an empty result set without a 0–0 range", () => {
    setup({ total: 0, onLimitChange: vi.fn() });
    expect(screen.getByText("No sources")).toBeInTheDocument();
  });

  it("advances and rewinds by exactly one page", async () => {
    const user = userEvent.setup();
    const { onOffsetChange } = setup({ offset: 50 });

    await user.click(screen.getByLabelText("Next page"));
    expect(onOffsetChange).toHaveBeenLastCalledWith(100);

    await user.click(screen.getByLabelText("Previous page"));
    expect(onOffsetChange).toHaveBeenLastCalledWith(0);
  });

  it("jumps to the first and last pages", async () => {
    const user = userEvent.setup();
    const { onOffsetChange } = setup({ offset: 50 });

    await user.click(screen.getByLabelText("Last page"));
    expect(onOffsetChange).toHaveBeenLastCalledWith(200);

    await user.click(screen.getByLabelText("First page"));
    expect(onOffsetChange).toHaveBeenLastCalledWith(0);
  });

  it("never navigates past either end", async () => {
    const user = userEvent.setup();
    setup({ offset: 0 });
    expect(screen.getByLabelText("Previous page")).toBeDisabled();
    expect(screen.getByLabelText("First page")).toBeDisabled();

    await user.click(screen.getByLabelText("Next page"));
    // A partial final page still counts as the end.
    setup({ offset: 200 });
    const nextButtons = screen.getAllByLabelText("Next page");
    const lastButtons = screen.getAllByLabelText("Last page");
    expect(nextButtons[nextButtons.length - 1]).toBeDisabled();
    expect(lastButtons[lastButtons.length - 1]).toBeDisabled();
  });

  it("shows the page position", () => {
    setup({ offset: 100 });
    expect(screen.getByText("3 / 5")).toBeInTheDocument();
  });

  it("hides itself when everything fits and the size is fixed", () => {
    const { container } = render(
      <Pagination total={3} limit={50} offset={0} onOffsetChange={vi.fn()} />,
    );
    expect(container).toBeEmptyDOMElement();
  });

  it("stays visible when the page size can be changed", () => {
    render(
      <Pagination
        total={3}
        limit={50}
        offset={0}
        onOffsetChange={vi.fn()}
        onLimitChange={vi.fn()}
      />,
    );
    expect(screen.getByLabelText("Rows per page")).toBeInTheDocument();
  });

  it("reports a new page size as a number", async () => {
    const user = userEvent.setup();
    const onLimitChange = vi.fn();
    render(
      <Pagination
        total={240}
        limit={50}
        offset={0}
        onOffsetChange={vi.fn()}
        onLimitChange={onLimitChange}
      />,
    );

    await user.selectOptions(screen.getByLabelText("Rows per page"), "100");
    expect(onLimitChange).toHaveBeenCalledWith(100);
  });
});

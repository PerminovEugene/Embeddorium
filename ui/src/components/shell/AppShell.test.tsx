import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { AppShell } from "./AppShell";

// The shell polls /health and the palette lazily loads entities. Stub fetch so
// the tests exercise the shell itself rather than the network.
beforeEach(() => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/health")) {
        return new Response(JSON.stringify({ status: "healthy" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response("[]", {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    })
  );
});

afterEach(() => vi.unstubAllGlobals());

const renderShell = (initialPath = "/") =>
  render(
    <MemoryRouter initialEntries={[initialPath]}>
      <Routes>
        <Route element={<AppShell />}>
          <Route index element={<div>search page</div>} />
          <Route path="datasets" element={<div>datasets page</div>} />
        </Route>
      </Routes>
    </MemoryRouter>
  );

describe("AppShell", () => {
  it("renders the sidebar navigation and the routed page", async () => {
    renderShell();
    expect(
      screen.getByRole("navigation", { name: "Primary" })
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Datasets/ })).toBeInTheDocument();
    expect(screen.getByText("search page")).toBeInTheDocument();
    // Let the health poll settle so its state update lands inside the test.
    await waitFor(() =>
      expect(screen.getByText("API reachable")).toBeInTheDocument()
    );
  });

  it("marks the active route for assistive tech", async () => {
    renderShell("/datasets");
    expect(screen.getByRole("link", { name: /Datasets/ })).toHaveAttribute(
      "aria-current",
      "page"
    );
    await waitFor(() =>
      expect(screen.getByText("API reachable")).toBeInTheDocument()
    );
  });

  it("reports API health once the probe resolves", async () => {
    renderShell();
    await waitFor(() =>
      expect(screen.getByText("API reachable")).toBeInTheDocument()
    );
  });

  it("opens the command palette with the keyboard shortcut", async () => {
    const user = userEvent.setup();
    renderShell();

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    await user.keyboard("{Meta>}k{/Meta}");
    expect(
      screen.getByRole("dialog", { name: "Command palette" })
    ).toBeInTheDocument();
  });

  it("navigates from the command palette", async () => {
    const user = userEvent.setup();
    renderShell();

    await user.keyboard("{Meta>}k{/Meta}");
    await user.type(
      screen.getByRole("textbox", { name: "Search commands" }),
      "datasets"
    );
    await user.keyboard("{Enter}");

    expect(screen.getByText("datasets page")).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("closes the palette on Escape", async () => {
    const user = userEvent.setup();
    renderShell();

    await user.keyboard("{Meta>}k{/Meta}");
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("does not hijack ⌘K while the user is typing in a field", async () => {
    const user = userEvent.setup();
    renderShell();

    // Focus the palette's own input via the trigger, then confirm a second
    // ⌘K inside a text field does not toggle the dialog shut unexpectedly.
    const input = document.createElement("input");
    document.body.appendChild(input);
    input.focus();

    await user.keyboard("{Meta>}k{/Meta}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    input.remove();
  });
});

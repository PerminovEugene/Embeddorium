import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import SettingsPage from "./SettingsPage";
import { SystemReset } from "../api/system";

const wipe = (removed: number, error: string | null = null) => ({
  removed,
  names: [],
  error,
});

const report = (over: Partial<SystemReset> = {}): SystemReset => ({
  postgres: wipe(42),
  qdrant: wipe(2),
  rabbitmq: wipe(0),
  files: wipe(3),
  errors: [],
  ...over,
});

const resetSystem = vi.fn(async () => report());

vi.mock("../api/system", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../api/system")>()),
  resetSystem: () => resetSystem(),
}));

beforeEach(() => {
  resetSystem.mockClear();
  resetSystem.mockResolvedValue(report());
});

describe("SettingsPage", () => {
  it("does not reset until the dialog is confirmed", async () => {
    const user = userEvent.setup();
    render(<SettingsPage />);

    await user.click(screen.getByRole("button", { name: "Reset workspace" }));
    expect(resetSystem).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(resetSystem).not.toHaveBeenCalled();
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("reports what each store gave up once confirmed", async () => {
    const user = userEvent.setup();
    render(<SettingsPage />);

    await user.click(screen.getByRole("button", { name: "Reset workspace" }));
    await user.click(screen.getByRole("button", { name: "Delete everything" }));

    await waitFor(() =>
      expect(screen.getByText("Reset complete")).toBeInTheDocument(),
    );
    expect(resetSystem).toHaveBeenCalledTimes(1);
    expect(screen.getByText("42")).toBeInTheDocument();
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("surfaces a store that refused while the rest were wiped", async () => {
    resetSystem.mockResolvedValue(
      report({
        qdrant: wipe(0, "connection refused"),
        errors: ["Qdrant: connection refused"],
      }),
    );
    const user = userEvent.setup();
    render(<SettingsPage />);

    await user.click(screen.getByRole("button", { name: "Reset workspace" }));
    await user.click(screen.getByRole("button", { name: "Delete everything" }));

    await waitFor(() =>
      expect(
        screen.getByText("Some stores were not cleared"),
      ).toBeInTheDocument(),
    );
    expect(
      screen.getByText("• Qdrant: connection refused"),
    ).toBeInTheDocument();
    expect(screen.getByText("failed")).toBeInTheDocument();
  });

  it("shows a failed call as an error, not as a completed reset", async () => {
    resetSystem.mockRejectedValue(new Error("Reset failed (500)"));
    const user = userEvent.setup();
    render(<SettingsPage />);

    await user.click(screen.getByRole("button", { name: "Reset workspace" }));
    await user.click(screen.getByRole("button", { name: "Delete everything" }));

    await waitFor(() =>
      expect(screen.getByText("Reset failed (500)")).toBeInTheDocument(),
    );
    expect(screen.queryByText("Reset complete")).not.toBeInTheDocument();
  });
});

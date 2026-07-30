import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import VariablesSection from "./VariablesSection";
import { FormProvider } from "./FormContext";
import { VariableGroupLibraryProvider } from "./VariableGroupLibrary";
import type { VariableGroup } from "../api/variableGroups";

const SAVED: VariableGroup[] = [
  {
    id: "g1",
    name: "book reviews",
    values: ["good", "bad"],
    createdAt: null,
    updatedAt: null,
  },
  {
    id: "g2",
    name: "pricing",
    values: ["enterprise"],
    createdAt: null,
    updatedAt: null,
  },
];

const renderSection = (
  groups: VariableGroup[] = SAVED,
  form?: React.ComponentProps<typeof FormProvider>["initialState"],
) => {
  return render(
    <VariableGroupLibraryProvider
      value={{ groups, loading: false, error: null, reload: vi.fn() }}
    >
      <FormProvider initialState={form}>
        <VariablesSection type="source" />
      </FormProvider>
    </VariableGroupLibraryProvider>,
  );
};

describe("VariablesSection", () => {
  it("keeps the saved library behind a picker instead of listing it", () => {
    renderSection();

    expect(screen.queryByText("book reviews")).not.toBeInTheDocument();
    expect(screen.queryByText("pricing")).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /from library/i }),
    ).toBeInTheDocument();
  });

  it("offers no picker when the library is empty", () => {
    renderSection([]);

    expect(
      screen.queryByRole("button", { name: /from library/i }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /add group/i }),
    ).toBeInTheDocument();
  });

  it("appends a group pre-filled from the picked library entry", async () => {
    const user = userEvent.setup();
    renderSection();

    await user.click(screen.getByRole("button", { name: /from library/i }));
    await user.click(screen.getByRole("menuitem", { name: /book reviews/ }));

    expect(screen.getByLabelText("Value for placeholder 0")).toHaveValue(
      "good",
    );
    expect(screen.getByLabelText("Value for placeholder 1")).toHaveValue("bad");
    // The badge attributing the group to its library entry only appears while
    // the values still match, so it is what proves the link was recorded.
    expect(screen.getByTitle("Loaded from “book reviews”")).toBeInTheDocument();
  });

  it("names a new group instead of saving it separately", async () => {
    const user = userEvent.setup();
    renderSection(SAVED, { sourceType: "db", saveResults: true });

    await user.click(screen.getByRole("button", { name: /add group/i }));

    // No "Save" action of its own: the group joins the library with the run.
    expect(
      screen.queryByRole("button", { name: /^save$/i }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByLabelText("Name for group 1 in the library"),
    ).toBeInTheDocument();
  });

  it("does not offer a name when the run is not being saved", async () => {
    const user = userEvent.setup();
    renderSection(SAVED, { sourceType: "db", saveResults: false });

    await user.click(screen.getByRole("button", { name: /add group/i }));

    expect(
      screen.queryByLabelText("Name for group 1 in the library"),
    ).not.toBeInTheDocument();
  });

  it("does not offer a name for a group already in the library", async () => {
    const user = userEvent.setup();
    renderSection(SAVED, { sourceType: "db", saveResults: true });

    await user.click(screen.getByRole("button", { name: /from library/i }));
    await user.click(screen.getByRole("menuitem", { name: /book reviews/ }));

    expect(
      screen.queryByLabelText("Name for group 1 in the library"),
    ).not.toBeInTheDocument();
  });
});

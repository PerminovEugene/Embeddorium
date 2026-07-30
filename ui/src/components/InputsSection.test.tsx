import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import InputsSection from "./InputsSection";
import { FormProvider } from "./FormContext";
import { SearchQueryLibraryProvider } from "./SearchQueryLibrary";
import type { SearchQuery } from "../api/evaluation";

const SAVED: SearchQuery[] = [
  {
    id: "q-saved",
    text: "pricing?",
    label: "pricing",
    isSaved: true,
    createdAt: null,
    updatedAt: null,
    evaluationCaseCount: 0,
    searchExecutionCount: 0,
  },
];

// DB search with the run being saved is what makes a new query worth labelling.
const renderInputs = (
  form: React.ComponentProps<typeof FormProvider>["initialState"],
) => {
  return render(
    <SearchQueryLibraryProvider
      value={{ queries: SAVED, loading: false, error: null, reload: vi.fn() }}
    >
      <FormProvider initialState={form}>
        <InputsSection type="source" savedQueries />
      </FormProvider>
    </SearchQueryLibraryProvider>,
  );
};

const label = () => screen.queryByLabelText("Label");

describe("InputsSection query saving", () => {
  it("offers a label for a new query when the run is being saved", () => {
    renderInputs({
      sourceType: "db",
      saveResults: true,
      sourceInputs: [{ id: "i1", text: "how do refunds work?" }],
    });

    // No checkbox to opt in: saving the run is the decision.
    expect(
      screen.queryByRole("checkbox", { name: /reusable query/i }),
    ).not.toBeInTheDocument();
    expect(label()).toBeInTheDocument();
  });

  it("hides the label when the run is not being saved", () => {
    renderInputs({
      sourceType: "db",
      saveResults: false,
      sourceInputs: [{ id: "i1", text: "how do refunds work?" }],
    });

    expect(label()).not.toBeInTheDocument();
  });

  it("hides the label in manual compare, which persists nothing", () => {
    renderInputs({
      sourceType: "manual",
      saveResults: true,
      sourceInputs: [{ id: "i1", text: "how do refunds work?" }],
    });

    expect(label()).not.toBeInTheDocument();
  });

  it("hides the label for a row bound to an already-saved query", () => {
    renderInputs({
      sourceType: "db",
      saveResults: true,
      sourceInputs: [{ id: "i1", text: "pricing?", queryId: "q-saved" }],
    });

    expect(label()).not.toBeInTheDocument();
  });

  it("keeps the typed label on the row", async () => {
    const user = userEvent.setup();
    renderInputs({
      sourceType: "db",
      saveResults: true,
      sourceInputs: [{ id: "i1", text: "how do refunds work?" }],
    });

    await user.type(screen.getByLabelText("Label"), "refunds");

    expect(screen.getByLabelText("Label")).toHaveValue("refunds");
  });
});

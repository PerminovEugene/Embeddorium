import { describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import PassageFinder from "./PassageFinder";
import type { Candidate, Judgment } from "../../api/evaluation";

const candidate = (startOffset: number): Candidate => ({
  documentId: "doc-1",
  startOffset,
  endOffset: startOffset + 40,
  text: `suggested passage at ${startOffset}`,
  sourceUrl: "https://example.test/a",
  score: 0.9,
  bestRank: 1,
  suggestedBy: ["dense"],
});

const judgment = (candidateSpan: Candidate, grade: 1 | 2 | 3): Judgment => ({
  id: "j1",
  caseId: "case-1",
  documentId: candidateSpan.documentId,
  startOffset: candidateSpan.startOffset,
  endOffset: candidateSpan.endOffset,
  quote: candidateSpan.text,
  grade,
  gradeLabel: "relevant",
  note: "",
  structuralPath: null,
  createdAt: null,
});

const renderFinder = (props: {
  candidates: Candidate[];
  judgments?: Judgment[];
  onAccept?: (c: Candidate, g: 1 | 2 | 3) => Promise<void>;
}) =>
  render(
    <PassageFinder
      documents={[]}
      documentTotal={0}
      documentFilter=""
      onDocumentFilterChange={vi.fn()}
      selectedDocumentId={null}
      onOpenDocument={vi.fn()}
      judgedDocumentIds={new Set()}
      pipelines={[{ id: "p1", name: "dense" }]}
      candidates={props.candidates}
      onSuggest={vi.fn()}
      onAccept={props.onAccept ?? (() => Promise.resolve())}
      judgments={props.judgments ?? []}
      hasSelectedCase
      busy={false}
    />,
  );

/** The grade chips of the nth suggestion card. */
const chips = (index: number) => {
  const card = screen.getAllByRole("listitem")[index];
  return {
    high: within(card).getByRole("button", { name: /highly relevant/i }),
    relevant: within(card).getByRole("button", { name: /^relevant/i }),
    partial: within(card).getByRole("button", { name: /partial/i }),
  };
};

describe("PassageFinder suggestions", () => {
  it("shows the grade a suggestion is already marked with", async () => {
    const first = candidate(0);
    renderFinder({ candidates: [first], judgments: [judgment(first, 2)] });
    await userEvent.click(screen.getByRole("tab", { name: /suggested/i }));

    expect(chips(0).relevant).toHaveAttribute("aria-pressed", "true");
    expect(chips(0).high).toHaveAttribute("aria-pressed", "false");
    expect(chips(0).partial).toHaveAttribute("aria-pressed", "false");
  });

  it("leaves an unmarked suggestion with no grade selected", async () => {
    renderFinder({ candidates: [candidate(0)] });
    await userEvent.click(screen.getByRole("tab", { name: /suggested/i }));

    for (const chip of Object.values(chips(0))) {
      expect(chip).toHaveAttribute("aria-pressed", "false");
    }
  });

  // The whole column used to disable its chips off the workspace-wide `busy`,
  // so grading one suggestion flashed every chip in the list.
  it("holds the in-flight state on the card being graded, not the list", async () => {
    let release = () => {};
    const onAccept = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          release = resolve;
        }),
    );
    renderFinder({
      candidates: [candidate(0), candidate(100)],
      onAccept,
    });
    await userEvent.click(screen.getByRole("tab", { name: /suggested/i }));

    await userEvent.click(chips(0).relevant);

    expect(chips(0).relevant).toBeDisabled();
    expect(chips(1).relevant).toBeEnabled();

    release();
    await waitFor(() => expect(chips(0).relevant).toBeEnabled());
  });
});

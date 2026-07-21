import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { RunStatus } from "./Badge";
import { MetricCard } from "./MetricCard";
import { CodeValue } from "./CodeValue";

describe("RunStatus", () => {
  it("renders a known status", () => {
    render(<RunStatus status="failed" />);
    expect(screen.getByText("failed")).toBeInTheDocument();
  });

  it("normalises underscores and casing", () => {
    render(<RunStatus status="IN_PROGRESS" />);
    expect(screen.getByText("in progress")).toBeInTheDocument();
  });

  it("renders an unknown status without inventing a colour", () => {
    // An unrecognised backend status must still be shown verbatim rather than
    // being coerced into a success or failure colour that would misreport it.
    render(<RunStatus status="quiesced" />);
    expect(screen.getByText("quiesced")).toBeInTheDocument();
  });

  it("renders a placeholder for a missing status", () => {
    render(<RunStatus status={null} />);
    expect(screen.getByText("—")).toBeInTheDocument();
  });
});

describe("MetricCard", () => {
  it("renders a measured value", () => {
    render(<MetricCard label="Recall@10" value={0.82} />);
    expect(screen.getByText("0.82")).toBeInTheDocument();
  });

  it("renders an em-dash — not a zero — when the metric is absent", () => {
    // Showing 0 for "not computed" would read as a real, terrible score.
    render(<MetricCard label="MRR" value={null} />);
    expect(screen.getByText("—")).toBeInTheDocument();
    expect(screen.queryByText("0")).not.toBeInTheDocument();
  });

  it("omits the unit when there is no value to qualify", () => {
    render(<MetricCard label="Latency" value={null} unit="ms" />);
    expect(screen.queryByText("ms")).not.toBeInTheDocument();
  });
});

describe("CodeValue", () => {
  it("keeps the full value reachable when truncated", () => {
    const id = "3f7a9c21-0b44-4e0e-9a11-77c2d4e51b93";
    render(<CodeValue value={id} truncate />);
    const el = screen.getByTitle(id);
    expect(el).toBeInTheDocument();
    // The rendered text is shortened, but the title carries the whole id.
    expect(el.textContent).not.toEqual(id);
    expect(el.textContent).toContain("…");
  });

  it("renders a fallback for an empty value", () => {
    render(<CodeValue value={null} />);
    expect(screen.getByText("—")).toBeInTheDocument();
  });
});

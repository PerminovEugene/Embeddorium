import React from "react";
import { CorpusState } from "../../api/evaluation";

// Surfaces whether a set's ground truth still matches the Dataset it was
// annotated against. This is deliberately prominent: a stale set that looks
// healthy would produce confident, wrong benchmark numbers.
//
// The chip carries an opaque light background rather than a translucent tint,
// because it renders both inside a light `.emd-panel` card (evaluation list)
// and on the dark page background (builder page header). A tint plus light text
// is legible on exactly one of those; a solid chip works on both.
const STYLES: Record<CorpusState, { label: string; className: string; hint: string }> = {
  current: {
    label: "Ground truth in sync",
    className: "bg-emerald-100 text-emerald-800 border-emerald-300",
    hint: "The dataset text is unchanged since these passages were marked, so the set is safe to run.",
  },
  stale: {
    label: "Dataset changed — review",
    className: "bg-amber-100 text-amber-800 border-amber-300",
    hint: "The dataset was prepared again and its text changed, so marked passages may now point at different content. Runs are blocked until reviewed.",
  },
  unknown: {
    label: "Not verified yet",
    className: "bg-slate-200 text-slate-700 border-slate-300",
    hint: "No corpus fingerprint pinned yet — prepare the Dataset first.",
  },
};

const CorpusStateBadge: React.FC<{ state: CorpusState }> = ({ state }) => {
  const style = STYLES[state] ?? STYLES.unknown;
  return (
    <span
      title={style.hint}
      className={`inline-flex items-center rounded-full border px-2.5 py-1 text-xs font-medium ${style.className}`}
    >
      {style.label}
    </span>
  );
};

export default CorpusStateBadge;

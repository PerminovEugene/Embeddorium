import React from "react";
import { PREPARATION_LABELS, PreparationStatus } from "./types";

// Color-coded pill for a dataset's preparation state. Styled to match the
// pipeline StatusBadge; `preparing` pulses to signal the page is polling.
//
// `prepared_with_errors` is amber rather than green on purpose: the corpus is
// indexable, but some sources failed and the user should know before treating
// it as complete.
const STYLES: Record<PreparationStatus, { pill: string; dot: string }> = {
  not_prepared: {
    pill: "bg-slate-100 text-slate-600 border-slate-300",
    dot: "bg-slate-400",
  },
  preparing: {
    pill: "bg-blue-50 text-blue-700 border-blue-200",
    dot: "bg-blue-500 animate-pulse",
  },
  prepared: {
    pill: "bg-green-50 text-green-700 border-green-200",
    dot: "bg-green-500",
  },
  prepared_with_errors: {
    pill: "bg-amber-50 text-amber-800 border-amber-200",
    dot: "bg-amber-500",
  },
  failed: {
    pill: "bg-red-50 text-red-700 border-red-200",
    dot: "bg-red-500",
  },
};

interface PreparationBadgeProps {
  status: PreparationStatus;
  className?: string;
}

const PreparationBadge: React.FC<PreparationBadgeProps> = ({
  status,
  className = "",
}) => {
  const style = STYLES[status] ?? STYLES.not_prepared;
  return (
    <span
      className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-semibold ${style.pill} ${className}`}
    >
      <span
        className={`h-1.5 w-1.5 rounded-full ${style.dot}`}
        aria-hidden="true"
      />
      {PREPARATION_LABELS[status] ?? status}
    </span>
  );
};

export default PreparationBadge;

import { RelevanceGrade } from "../../api/evaluation";

/**
 * The relevance scale, defined once.
 *
 * A grade is an **ordinal intensity**, not a status, so it is drawn as one hue
 * at three strengths rather than three unrelated colours. The previous scale
 * used green / amber / sky, which read as good / warning / info — it implied
 * that a partially-relevant passage was some kind of problem, and it spent two
 * of the app's reserved status colours (`ok`, `warn`) on something that is not
 * a status at all. Those are needed here for what they actually mean:
 * annotated vs. not.
 *
 * The hue is `secondary`, which the token file already assigns to evaluation.
 * Search owns cyan; a marked passage is the most characteristic thing in the
 * evaluation half of the app, so it is where that identity belongs.
 */
export const GRADE_ORDER: RelevanceGrade[] = [3, 2, 1];

export const GRADE_SHORT: Record<RelevanceGrade, string> = {
  3: "Highly relevant",
  2: "Relevant",
  1: "Partial",
};

/** Highlight treatment for a marked span inside the canonical text. */
export const GRADE_HIGHLIGHT: Record<RelevanceGrade, string> = {
  3: "bg-secondary/35 border-b-2 border-secondary",
  2: "bg-secondary/20 border-b-2 border-secondary/60",
  1: "bg-secondary/10 border-b-2 border-secondary/35",
};

/** The same ramp as a small swatch, for legends and grade pickers. */
export const GRADE_SWATCH: Record<RelevanceGrade, string> = {
  3: "bg-secondary",
  2: "bg-secondary/60",
  1: "bg-secondary/30",
};

/**
 * The ramp as a left rule, for a block whose grade is already decided.
 *
 * Shared by the marked-passage list and the suggestion cards, so a passage
 * carries the same edge in the column where it was accepted and the column
 * where it is read back.
 */
export const GRADE_RULE: Record<RelevanceGrade, string> = {
  3: "border-l-secondary",
  2: "border-l-secondary/60",
  1: "border-l-secondary/35",
};

/**
 * A grade chip that is the current choice.
 *
 * The chip takes the grade's own strength from the ramp rather than a generic
 * "active" fill: the selected state and *which* grade was selected are then the
 * same signal, which matters at this size, where the swatch alone is 6px.
 */
export const GRADE_CHIP_ON: Record<RelevanceGrade, string> = {
  3: "border-secondary bg-secondary/25 text-ink",
  2: "border-secondary/70 bg-secondary/15 text-ink",
  1: "border-secondary/45 bg-secondary/10 text-ink",
};

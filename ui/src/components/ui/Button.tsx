import React from "react";
import { Loader2 } from "lucide-react";
import { cx } from "./cx";

type Variant = "primary" | "secondary" | "ghost" | "danger";
type Size = "sm" | "md" | "lg";

// Variant styling lives here only. Pages must not re-declare button classes.
const VARIANTS: Record<Variant, string> = {
  // Filled cyan with dark text — the only high-emphasis action per view.
  primary:
    "border border-accent/40 bg-accent/15 text-accent font-semibold hover:bg-accent/25 " +
    "disabled:border-accent/20 disabled:bg-accent/10 disabled:text-accent/50",
  secondary:
    "border border-line bg-surface-raised text-ink hover:border-line-strong " +
    "hover:bg-surface-raised/70 disabled:text-ink-muted",
  ghost:
    "text-ink-dim hover:bg-surface-raised hover:text-ink disabled:text-ink-muted",
  danger:
    "border border-danger/40 text-danger hover:bg-danger/10 " +
    "hover:border-danger disabled:text-danger/40",
};

const SIZES: Record<Size, string> = {
  sm: "h-6 px-2 text-[11px] gap-1",
  md: "h-7 px-2.5 text-[12px] gap-1.5",
  lg: "h-8 px-3 text-[13px] gap-2",
};

interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  size?: Size;
  // Swaps the leading icon for a spinner and blocks interaction.
  loading?: boolean;
  icon?: React.ReactNode;
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  (
    {
      variant = "secondary",
      size = "md",
      loading = false,
      icon,
      children,
      className,
      disabled,
      type = "button",
      ...rest
    },
    ref,
  ) => (
    <button
      ref={ref}
      type={type}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={cx(
        "inline-flex items-center justify-center rounded-sm whitespace-nowrap",
        "cursor-pointer transition-colors duration-150 disabled:cursor-not-allowed",
        SIZES[size],
        VARIANTS[variant],
        className,
      )}
      {...rest}
    >
      {loading ? (
        <Loader2 aria-hidden size={13} className="animate-spin" />
      ) : (
        icon
      )}
      {children}
    </button>
  ),
);
Button.displayName = "Button";

interface IconButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  // Required: icon-only controls carry no visible text.
  label: string;
  icon: React.ReactNode;
  variant?: Variant;
  size?: Size;
}

/** Square icon-only button. `label` becomes its accessible name and tooltip. */
export const IconButton: React.FC<IconButtonProps> = ({
  label,
  icon,
  variant = "ghost",
  size = "md",
  className,
  type = "button",
  ...rest
}) => (
  <button
    type={type}
    aria-label={label}
    title={label}
    className={cx(
      "inline-flex shrink-0 items-center justify-center rounded-sm",
      "cursor-pointer transition-colors duration-150 disabled:cursor-not-allowed",
      size === "sm" ? "h-6 w-6" : "h-7 w-7",
      VARIANTS[variant],
      className,
    )}
    {...rest}
  >
    {icon}
  </button>
);

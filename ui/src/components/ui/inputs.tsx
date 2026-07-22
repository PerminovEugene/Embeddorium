import React from "react";
import { Search, ChevronDown } from "lucide-react";
import { cx } from "./cx";
import { controlClass } from "./controls";

/**
 * Every form control shares this base so borders, focus and disabled states
 * can never drift apart between inputs, selects and textareas.
 */
const CONTROL = controlClass;

// Applied when a field has failed validation.
const INVALID = "border-danger hover:border-danger focus:border-danger";

interface FieldProps {
  label: string;
  htmlFor?: string;
  error?: string;
  // Help text explaining what the control does or what units it expects.
  description?: React.ReactNode;
  required?: boolean;
  children: React.ReactNode;
  className?: string;
}

/**
 * Label + control + inline validation message. The error is wired to the
 * control through `aria-describedby` by the caller passing a matching id.
 */
export const Field: React.FC<FieldProps> = ({
  label,
  htmlFor,
  error,
  description,
  required,
  children,
  className,
}) => (
  <div className={cx("flex min-w-0 flex-col gap-1", className)}>
    <label
      htmlFor={htmlFor}
      className="text-[11px] font-medium text-ink-dim"
    >
      {label}
      {required && (
        <span aria-hidden className="ml-0.5 text-danger">
          *
        </span>
      )}
    </label>
    {children}
    {description && !error && (
      <span className="text-[11px] text-ink-muted">{description}</span>
    )}
    {error && (
      <span
        id={htmlFor ? `${htmlFor}-error` : undefined}
        role="alert"
        className="text-[11px] text-danger"
      >
        {error}
      </span>
    )}
  </div>
);

interface TextInputProps
  extends React.InputHTMLAttributes<HTMLInputElement> {
  invalid?: boolean;
  // Renders the value in mono — for ids, paths, model names, URLs.
  mono?: boolean;
}

export const TextInput = React.forwardRef<HTMLInputElement, TextInputProps>(
  ({ className, invalid, mono, ...rest }, ref) => (
    <input
      ref={ref}
      aria-invalid={invalid || undefined}
      className={cx(CONTROL, mono && "font-mono", invalid && INVALID, className)}
      {...rest}
    />
  )
);
TextInput.displayName = "TextInput";

/** Numeric input. Always mono and tabular so digits line up column-to-column. */
export const NumberInput = React.forwardRef<HTMLInputElement, TextInputProps>(
  ({ className, invalid, ...rest }, ref) => (
    <input
      ref={ref}
      type="number"
      inputMode="numeric"
      aria-invalid={invalid || undefined}
      className={cx(
        CONTROL,
        "font-mono tabular-nums",
        invalid && INVALID,
        className
      )}
      {...rest}
    />
  )
);
NumberInput.displayName = "NumberInput";

interface TextareaProps
  extends React.TextareaHTMLAttributes<HTMLTextAreaElement> {
  invalid?: boolean;
  mono?: boolean;
}

export const Textarea = React.forwardRef<HTMLTextAreaElement, TextareaProps>(
  ({ className, invalid, mono, rows = 3, ...rest }, ref) => (
    <textarea
      ref={ref}
      rows={rows}
      aria-invalid={invalid || undefined}
      className={cx(
        CONTROL,
        "resize-y leading-relaxed",
        mono && "font-mono",
        invalid && INVALID,
        className
      )}
      {...rest}
    />
  )
);
Textarea.displayName = "Textarea";

export interface SelectOption {
  value: string;
  label: string;
  disabled?: boolean;
}

interface SelectProps extends React.SelectHTMLAttributes<HTMLSelectElement> {
  options: SelectOption[];
  invalid?: boolean;
  // Rendered as a disabled leading option when the value is empty.
  placeholder?: string;
}

export const Select = React.forwardRef<HTMLSelectElement, SelectProps>(
  ({ options, className, invalid, placeholder, ...rest }, ref) => (
    <div className="relative">
      <select
        ref={ref}
        aria-invalid={invalid || undefined}
        className={cx(
          CONTROL,
          "cursor-pointer appearance-none pr-6",
          invalid && INVALID,
          className
        )}
        {...rest}
      >
        {placeholder && (
          <option value="" disabled>
            {placeholder}
          </option>
        )}
        {options.map((o) => (
          <option key={o.value} value={o.value} disabled={o.disabled}>
            {o.label}
          </option>
        ))}
      </select>
      <ChevronDown
        aria-hidden
        size={12}
        className="pointer-events-none absolute top-1/2 right-1.5 -translate-y-1/2 text-ink-muted"
      />
    </div>
  )
);
Select.displayName = "Select";

interface SearchInputProps
  extends Omit<React.InputHTMLAttributes<HTMLInputElement>, "onChange"> {
  value: string;
  onValueChange: (value: string) => void;
}

/** Filter box with a leading icon. Controlled by the parent. */
export const SearchInput: React.FC<SearchInputProps> = ({
  value,
  onValueChange,
  className,
  placeholder = "Filter…",
  ...rest
}) => (
  <div className={cx("relative min-w-0", className)}>
    <Search
      aria-hidden
      size={12}
      className="pointer-events-none absolute top-1/2 left-2 -translate-y-1/2 text-ink-muted"
    />
    <input
      type="search"
      value={value}
      placeholder={placeholder}
      onChange={(e) => onValueChange(e.target.value)}
      className={cx(CONTROL, "pl-6")}
      {...rest}
    />
  </div>
);

interface ToggleProps {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  label: string;
  description?: string;
  disabled?: boolean;
  id?: string;
}

/** Switch for a boolean setting. Uses a real checkbox for keyboard support. */
export const Toggle: React.FC<ToggleProps> = ({
  checked,
  onCheckedChange,
  label,
  description,
  disabled,
  id,
}) => (
  <label
    className={cx(
      "flex items-start gap-2",
      disabled ? "cursor-not-allowed opacity-50" : "cursor-pointer"
    )}
  >
    <input
      id={id}
      type="checkbox"
      role="switch"
      checked={checked}
      disabled={disabled}
      onChange={(e) => onCheckedChange(e.target.checked)}
      className="peer sr-only"
    />
    <span
      aria-hidden
      className={cx(
        "mt-px flex h-4 w-7 shrink-0 items-center rounded-full border p-px",
        "transition-colors duration-150",
        "peer-focus-visible:outline peer-focus-visible:outline-2",
        "peer-focus-visible:outline-accent peer-focus-visible:outline-offset-1",
        checked ? "border-accent bg-accent/30" : "border-line bg-surface-input"
      )}
    >
      <span
        className={cx(
          "h-3 w-3 rounded-full transition-transform duration-150",
          checked
            ? "translate-x-3 bg-ink"
            : "translate-x-0 bg-ink-muted"
        )}
      />
    </span>
    <span className="min-w-0">
      <span className="block text-[12px] text-ink">{label}</span>
      {description && (
        <span className="block text-[11px] text-ink-muted">{description}</span>
      )}
    </span>
  </label>
);

interface CheckboxProps
  extends Omit<React.InputHTMLAttributes<HTMLInputElement>, "type"> {
  label: React.ReactNode;
}

export const Checkbox = React.forwardRef<HTMLInputElement, CheckboxProps>(
  ({ label, className, disabled, ...rest }, ref) => (
    <label
      className={cx(
        "flex items-center gap-1.5 text-[12px] text-ink",
        disabled ? "cursor-not-allowed opacity-50" : "cursor-pointer"
      )}
    >
      <input
        ref={ref}
        type="checkbox"
        disabled={disabled}
        className={cx(
          "h-3.5 w-3.5 shrink-0 accent-[var(--color-accent)]",
          className
        )}
        {...rest}
      />
      <span className="min-w-0">{label}</span>
    </label>
  )
);
Checkbox.displayName = "Checkbox";

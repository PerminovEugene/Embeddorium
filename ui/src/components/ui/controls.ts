/**
 * The shared form-control class.
 *
 * Lives in its own module (rather than beside the input components) so that
 * importing it does not break React Fast Refresh, which requires component
 * files to export only components.
 *
 * Use the `TextInput`/`Select`/`Textarea` components where possible; reach for
 * this only when a native element must be styled directly.
 */
export const controlClass =
  "w-full rounded-sm border border-line bg-surface-input px-2 py-1 " +
  "text-[12px] text-ink placeholder:text-ink-muted " +
  "transition-colors duration-150 " +
  "hover:border-line-strong focus:border-accent " +
  "disabled:cursor-not-allowed disabled:bg-surface-panel disabled:text-ink-muted";

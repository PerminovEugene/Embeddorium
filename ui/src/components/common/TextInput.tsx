import { TextInput } from "../ui";

/**
 * MIGRATION SHIM — re-exports the design-system `TextInput`.
 *
 * The old control was a white input, which is unreadable on the new dark
 * surfaces. New code should import from `components/ui` directly; this file
 * is deleted once its last consumer is migrated.
 */
export default TextInput;

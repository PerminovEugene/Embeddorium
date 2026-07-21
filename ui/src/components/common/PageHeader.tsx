import React from "react";
import { PageHeader as UiPageHeader } from "../ui";

interface PageHeaderProps {
  // Retained for source compatibility; the new header has no eyebrow slot.
  eyebrow?: string;
  title: string;
  description?: string;
  actions?: React.ReactNode;
}

/**
 * MIGRATION SHIM — delegates to the design-system `PageHeader`.
 *
 * The old decorative treatment (Cinzel serif, uppercase, accent bar) is gone;
 * pages still importing this get the compact header instead. New code should
 * use the `Page` primitive, which renders the header and content region
 * together. Deleted once its last consumer is migrated.
 */
const PageHeader: React.FC<PageHeaderProps> = ({
  title,
  description,
  actions,
}) => (
  <UiPageHeader
    title={title}
    description={description}
    actions={actions}
    className="-mx-4 -mt-4 mb-4"
  />
);

export default PageHeader;

import React from "react";
import { Panel, PanelBody, PanelHeader } from "../ui";

interface CardProps {
  title?: string;
  children: React.ReactNode;
  className?: string;
  padding?: "comfortable" | "tight";
}

/**
 * MIGRATION SHIM — delegates to the `Panel` primitive.
 *
 * Kept so pages that have not been migrated yet keep working and pick up the
 * new surface treatment. New code must use `Panel`/`PanelHeader`/`PanelBody`
 * directly; this file is deleted once its last consumer is migrated.
 */
const Card: React.FC<CardProps> = ({
  title,
  children,
  className = "",
  padding = "comfortable",
}) => (
  <Panel className={className}>
    {title && <PanelHeader title={title} />}
    <PanelBody padding={padding === "tight" ? "tight" : "default"}>
      {children}
    </PanelBody>
  </Panel>
);

export default Card;

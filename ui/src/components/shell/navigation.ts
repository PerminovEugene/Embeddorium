import {
  Boxes,
  Database,
  GitBranch,
  ListChecks,
  Play,
  Search,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";

export interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
  // Short line used by the command palette, not shown in the sidebar.
  hint: string;
  // react-router `end` matching, for the index route.
  end?: boolean;
}

/**
 * Primary navigation.
 *
 * Deliberately limited to routes that exist and are backed by real endpoints.
 * The original brief also called for a configuration section (Rerankers,
 * Chunking, Metadata Fields, Settings) and a workspace switcher — the backend
 * has no endpoints, pages or project concept behind any of those, so shipping
 * them would mean shipping dead controls. They are omitted until there is
 * something for them to open.
 */
export const NAV_ITEMS: NavItem[] = [
  {
    to: "/",
    label: "Search",
    icon: Search,
    hint: "Run a query, compare saved runs, browse search history",
    end: true,
  },
  {
    to: "/datasets",
    label: "Datasets",
    icon: Database,
    hint: "Sources, documents and preparation config",
  },
  {
    to: "/evaluation",
    label: "Evaluation",
    icon: ListChecks,
    hint: "Evaluation sets, judgments and metrics",
  },
  {
    to: "/providers",
    label: "Providers",
    icon: Boxes,
    hint: "Embedding, reranking and cross-encoder providers",
  },
  {
    to: "/ingestion-pipelines",
    label: "Pipelines",
    icon: GitBranch,
    hint: "Ingestion pipeline configuration",
  },
  {
    to: "/pipeline-runs",
    label: "Indexing Runs",
    icon: Play,
    hint: "Indexing run history and status",
  },
];

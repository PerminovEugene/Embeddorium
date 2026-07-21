import React from "react";
import ScrollableList from "../common/ScrollableList";
import PreparationBadge from "./PreparationBadge";
import { Dataset } from "./types";

interface DatasetListProps {
  datasets: Dataset[];
  selectedId: string | null;
  onSelect: (dataset: Dataset) => void;
  loading?: boolean;
}

// Dataset-specific binding of the generic ScrollableList.
const DatasetList: React.FC<DatasetListProps> = ({
  datasets,
  selectedId,
  onSelect,
  loading,
}) => {
  if (loading) {
    return <p className="text-emd-placeholder text-sm p-3">Loading…</p>;
  }

  return (
    <ScrollableList<Dataset>
      items={datasets}
      getKey={(d) => d.id}
      selectedKey={selectedId}
      onSelect={onSelect}
      emptyMessage="No datasets yet."
      className="max-h-[60vh]"
      renderItem={(d) => (
        <div className="flex flex-col gap-1 min-w-0">
          <span className="font-medium truncate">{d.name}</span>
          <span className="text-xs opacity-70 uppercase tracking-wide">
            {d.sourceType}
          </span>
          {/* Preparation state decides whether a pipeline can index this
              dataset at all, so it belongs in the list, not just the detail. */}
          <PreparationBadge status={d.preparationStatus} />
        </div>
      )}
    />
  );
};

export default DatasetList;

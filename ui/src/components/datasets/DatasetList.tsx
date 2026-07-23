import React from "react";
import MasterList, { MasterListItem } from "../common/MasterList";
import PreparationBadge from "./PreparationBadge";
import { Dataset } from "./types";

interface DatasetListProps {
  datasets: Dataset[];
  selectedId: string | null;
  onSelect: (dataset: Dataset) => void;
  loading?: boolean;
}

// Dataset-specific binding of the shared MasterList.
const DatasetList: React.FC<DatasetListProps> = ({
  datasets,
  selectedId,
  onSelect,
  loading,
}) => (
  <MasterList<Dataset>
    items={datasets}
    getKey={(d) => d.id}
    selectedKey={selectedId}
    onSelect={onSelect}
    loading={loading}
    empty="No datasets yet."
    className="min-h-0 flex-1"
    renderItem={(d, { selected }) => (
      <MasterListItem
        selected={selected}
        title={d.name}
        // Preparation state decides whether a pipeline can index this dataset
        // at all, so it belongs in the list, not just the detail.
        badge={<PreparationBadge status={d.preparationStatus} />}
        subtitle={
          <span className="uppercase tracking-wide">{d.sourceType}</span>
        }
      />
    )}
  />
);

export default DatasetList;

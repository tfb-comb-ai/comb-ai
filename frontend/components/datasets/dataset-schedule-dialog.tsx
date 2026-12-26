"use client";





import { ScheduleDialog } from "@/components/tasks/schedule-dialog";
import { useDatasetCollection } from "@/lib/hooks";

export function DatasetScheduleDialog({
  id,
  tables,
  onClose,
}: {
  id: string;
  tables: { id: string; name: string }[];
  onClose: () => void;
}) {
  const record = useDatasetCollection(id);
  const spaceId = record.data?.draft.space_id;
  if (!spaceId) return null;
  return <ScheduleDialog spaceId={spaceId} collectionId={id} tables={tables} onClose={onClose} />;
}

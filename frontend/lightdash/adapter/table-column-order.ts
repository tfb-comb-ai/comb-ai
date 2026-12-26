/* SHUZI-PATCH






 */
export function reorderColumnSlots(columnOrder: string[], rows: string[]): string[] {
  const present = new Set(columnOrder);
  const queue = rows.filter((id) => present.has(id));
  const moving = new Set(queue);
  return columnOrder.map((id) => (moving.has(id) ? (queue.shift() as string) : id));
}

/* SHUZI-PATCH



 */
export function moveMetric(
  columnOrder: string[],
  metrics: string[],
  fieldId: string,
  index: number,
): string[] {
  const rest = metrics.filter((id) => id !== fieldId);
  return reorderColumnSlots(columnOrder, [...rest.slice(0, index), fieldId, ...rest.slice(index)]);
}

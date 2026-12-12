export function formatMetric(value: number | null, unit: string): string {
  if (value === null) return '—';
  const formatted = Number.isInteger(value) ? String(value) : value.toFixed(2);
  return unit ? `${formatted} ${unit}` : formatted;
}

export function formatDelta(value: number | null, unit: string): string {
  if (value === null) return 'N/A';
  const sign = value > 0 ? '+' : '';
  const formatted = Number.isInteger(value) ? String(value) : value.toFixed(2);
  return unit ? `${sign}${formatted} ${unit}` : `${sign}${formatted}`;
}

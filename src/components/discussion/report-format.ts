import type { RunReportInput } from '../../lib/run-report';

export const number = new Intl.NumberFormat('en', { maximumFractionDigits: 2 });

export function memory(gib: number | undefined) {
  if (gib === undefined) return '—';
  return gib < 1 ? `${number.format(Math.round(gib * 1024))} MiB` : `${number.format(gib)} GiB`;
}

export function rate(value: number | undefined) {
  return value === undefined ? '—' : `${number.format(value)} tok/s`;
}

export const passed = (report: RunReportInput) => report.verdict === 'works' && report.profile?.sample_match !== false;

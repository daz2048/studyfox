import { currentLocale, i18n } from '../i18n/index.ts';
import { DAY_MS, HOUR_MS, MINUTE_MS } from './time.ts';

const decimal = (n: number, digits: number) =>
  new Intl.NumberFormat(currentLocale(), {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(n);

export function formatNumber(n: number): string {
  return new Intl.NumberFormat(currentLocale()).format(n);
}

/** Compact interval label for the rating buttons, in the active language: `<1m`, `10m`, `4d`, `3mo`. */
export function formatInterval(ms: number): string {
  if (ms < MINUTE_MS) return i18n.t('common:interval.lessThanMinute');
  if (ms < HOUR_MS) return i18n.t('common:interval.minutes', { count: Math.round(ms / MINUTE_MS) });
  if (ms < DAY_MS) return i18n.t('common:interval.hours', { count: Math.round(ms / HOUR_MS) });
  const days = ms / DAY_MS;
  if (days < 30) return i18n.t('common:interval.days', { count: Math.round(days) });
  if (days < 365) return i18n.t('common:interval.months', { count: Math.round(days / 30) });
  return i18n.t('common:interval.years', { value: decimal(days / 365, 1) });
}

export function formatDateTime(ms: number): string {
  return new Date(ms).toLocaleString(currentLocale(), { dateStyle: 'medium', timeStyle: 'short' });
}

export function formatDate(ms: number): string {
  return new Date(ms).toLocaleDateString(currentLocale(), { dateStyle: 'medium' });
}

export function formatTime(ms: number): string {
  return new Date(ms).toLocaleTimeString(currentLocale(), { timeStyle: 'medium' });
}

/** Seconds with one decimal, for short durations: `4.2`. */
export function formatSeconds(ms: number): string {
  return decimal(ms / 1000, 1);
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 ** 2) return `${decimal(n / 1024, 1)} KB`;
  if (n < 1024 ** 3) return `${decimal(n / 1024 ** 2, 1)} MB`;
  return `${decimal(n / 1024 ** 3, 2)} GB`;
}

/** `yyyymmdd-hhmm` in local time, used in backup file names. */
export function fileStamp(ms: number): string {
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
}

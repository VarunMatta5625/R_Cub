const DAY = 86_400_000;
// Intl formatters are expensive to construct; build each once.
const timeFmt = new Intl.DateTimeFormat([], { hour: "numeric", minute: "2-digit" });
const weekdayFmt = new Intl.DateTimeFormat([], { weekday: "long" });
const dayFmt = new Intl.DateTimeFormat([], { day: "numeric", month: "short" });
const dayYearFmt = new Intl.DateTimeFormat([], { day: "numeric", month: "short", year: "numeric" });
const fullFmt = new Intl.DateTimeFormat([], { dateStyle: "medium", timeStyle: "short" });

export function relTime(ts: number): string {
  const d = new Date(ts);
  const now = new Date();
  const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  if (ts >= startToday) return timeFmt.format(d);
  if (ts >= startToday - DAY) return "Yesterday";
  if (ts >= startToday - 6 * DAY) return weekdayFmt.format(d);
  return (d.getFullYear() === now.getFullYear() ? dayFmt : dayYearFmt).format(d);
}
export const fullDate = (ts: number) => fullFmt.format(new Date(ts));

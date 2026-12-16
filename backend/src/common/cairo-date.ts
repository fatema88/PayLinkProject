const CAIRO_DATE_FORMATTER = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Africa/Cairo',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});

export function cairoDateString(date: Date): string {
  const parts = CAIRO_DATE_FORMATTER.formatToParts(date);
  const values = new Map(parts.map((part) => [part.type, part.value]));
  return `${values.get('year')}-${values.get('month')}-${values.get('day')}`;
}

export function cairoDayBounds(date: string): { start: Date; end: Date } {
  const nextDate = new Date(`${date}T00:00:00.000Z`);
  nextDate.setUTCDate(nextDate.getUTCDate() + 1);
  return {
    start: cairoMidnightUtc(date),
    end: cairoMidnightUtc(nextDate.toISOString().slice(0, 10)),
  };
}

function cairoMidnightUtc(date: string): Date {
  const dateParts = date.split('-').map(Number);
  const year = dateParts[0] ?? 0;
  const month = dateParts[1] ?? 1;
  const day = dateParts[2] ?? 1;
  const target = Date.UTC(year, month - 1, day);
  let timestamp = target;

  for (let attempt = 0; attempt < 4; attempt++) {
    const parts = Object.fromEntries(
      CAIRO_DATE_FORMATTER.formatToParts(new Date(timestamp))
        .filter((part) => part.type !== 'literal')
        .map((part) => [part.type, Number(part.value)]),
    );
    const localAsUtc = Date.UTC(
      Number(parts['year']),
      Number(parts['month']) - 1,
      Number(parts['day']),
      Number(parts['hour']),
      Number(parts['minute']),
      Number(parts['second']),
    );
    const adjustment = target - localAsUtc;
    timestamp += adjustment;
    if (adjustment === 0) {
      break;
    }
  }

  return new Date(timestamp);
}

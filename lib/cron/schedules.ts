import { crons } from '../../vercel.json';

// These two weekly schedules were added between Mondays. Reports covering
// their launch must not count the previous Monday as a missed run.
const firstScheduledDay: Record<string, string> = {
  'food-truck-logos': '2026-12-28',
  'traffic-report': '2026-12-28',
};

type Run = { job_name: string; started_at: Date };

// Vercel schedules use UTC. Reject unsupported expressions so a new schedule
// can't silently fall out of the report.
function values(field: string, limit: number) {
  if (/^\*(\/\d+)?$/.test(field)) {
    const step = field === '*' ? 1 : Number(field.slice(2));
    if (step > 0) return Array.from({ length: limit }, (_, i) => i).filter((i) => i % step === 0);
  }
  if (/^\d+(,\d+)*$/.test(field) && field.split(',').every((n) => Number(n) < limit))
    return field.split(',').map(Number);
  throw new Error('Unsupported cron field: ' + field);
}

export function missedSchedules(runs: Run[], now: Date, days: number, schedules = crons) {
  const minute = 60000;
  const day = 1440 * minute;
  const problems: string[] = [];
  for (const { path, schedule } of schedules) {
    const [m, h, dom, month, dow, ...rest] = schedule.split(' ');
    if (dom !== '*' || month !== '*' || rest.length)
      throw new Error('Unsupported schedule: ' + schedule);
    const job = path.split('/').pop()!;
    const first = Date.parse(firstScheduledDay[job] ?? '1970-01-01');
    const successes = runs.filter((r) => r.job_name === job).map((r) => r.started_at.getTime());
    const weekdays = values(dow, 7);
    const hours = values(h, 24);
    const minutes = values(m, 60);
    const end = now.getTime() - 30 * minute;
    // Include at least the last due run even for weekly jobs.
    const start = now.getTime() - days * day;
    let lastDue = 0;
    const missed: number[] = [];
    for (
      let midnight = Math.floor(Math.min(start, end - 7 * day) / day) * day;
      midnight <= end;
      midnight += day
    ) {
      if (!weekdays.includes(new Date(midnight).getUTCDay())) continue;
      for (const hour of hours)
        for (const min of minutes) {
          const due = midnight + (hour * 60 + min) * minute;
          if (due > end || due < first) continue;
          lastDue = Math.max(lastDue, due);
          if (due >= start && !covered(due)) missed.push(due);
        }
    }
    function covered(due: number) {
      return successes.some((time) => time >= due - minute && time <= due + 30 * minute);
    }
    if (lastDue && lastDue < start && !covered(lastDue)) missed.push(lastDue);
    if (missed.length)
      problems.push(
        `${job}: ${missed.length} missing scheduled success(es), latest due ${new Date(Math.max(...missed)).toISOString()}.`
      );
  }
  return problems;
}

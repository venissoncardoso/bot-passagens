const WEEKDAY_MAP = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

function localParts(now, timeZone) {
  const tz = timeZone || 'America/Fortaleza';
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    hour12: false,
    weekday: 'short'
  }).formatToParts(now);
  const map = Object.fromEntries(parts.map(p => [p.type, p.value]));
  const hour = Number(map.hour) === 24 ? 0 : Number(map.hour);
  const weekday = WEEKDAY_MAP[map.weekday] ?? -1;
  const dateKey = `${map.year}-${map.month}-${map.day}`;
  return { dateKey, weekday, hour };
}

export function shouldSendWeeklyBackup({
  now = new Date(),
  timeZone = 'America/Fortaleza',
  prevState = {},
  targetWeekday = 0,
  targetHour = 9
} = {}) {
  const { dateKey, weekday, hour } = localParts(now, timeZone);
  if (weekday !== targetWeekday || hour < targetHour) {
    return { due: false, dateKey, nextState: prevState ?? {} };
  }
  if (prevState?.lastSentDate === dateKey) {
    return { due: false, dateKey, nextState: prevState };
  }
  return {
    due: true,
    dateKey,
    nextState: {
      ...(prevState ?? {}),
      lastSentDate: dateKey,
      sentAt: now.toISOString()
    }
  };
}

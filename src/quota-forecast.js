export function forecast(q, factor = 1) {
  if (q.blocked || q.balance == null || !q.rate || q.stale || (q.renewal && !q.until)) return null;
  const pace = q.rate * factor;
  const coverage = Math.floor(q.balance / pace);
  const demand = q.until ? Math.ceil(Math.max(0, pace - q.todaySpent) + (q.until - 1) * pace - 1e-9) : null;
  return { coverage, demand, margin: demand == null ? null : q.balance - demand };
}

// Primeiro dia em que o saldo não cobriria toda a demanda projetada.
export function shortfallDay(q, day, factor = 1) {
  const estimate = forecast(q, factor);
  if (!estimate || !(estimate.margin < 0) || q.id === 'searchapi') return null;
  const pace = q.rate * factor;
  const offset = Math.floor((q.balance + Math.min(q.todaySpent, pace)) / pace + 1e-9);
  return new Date(Date.parse(day) + offset * 86400000).toISOString().slice(0, 10);
}

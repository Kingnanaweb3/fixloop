/**
 * Orders lost while checkout is down. A plain estimate the owner can check,
 * not a model's guess: their own recent order rate times the minutes down.
 * Until a site has history we use the rate it was set up with.
 */
export function ordersLost(ordersPerHour: number, minutesDown: number): number {
  return Math.round((ordersPerHour * minutesDown) / 60 * 10) / 10;
}

export function minutesBetween(from: Date, to: Date): number {
  return Math.max(0, Math.round((to.getTime() - from.getTime()) / 60_000));
}

/**
 * The orders-lost counter for one incident. It runs from the first failed
 * check until a passing check resolves the incident, and stays at that
 * number afterwards. A bot block means our checker was stopped, not the
 * shoppers, so it counts nothing.
 */
export function incidentOrdersLost(
  incident: { openedAt: Date; resolvedAt: Date | null; kind: string | null },
  ordersPerHour: number,
  now: Date,
): number {
  if (incident.kind === 'bot_block') return 0;
  return ordersLost(ordersPerHour, minutesBetween(incident.openedAt, incident.resolvedAt ?? now));
}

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

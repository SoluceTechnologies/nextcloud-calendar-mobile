export function nextHalfHour(date: Date): Date {
  const halfHours = Math.min(47, Math.ceil((date.getHours() * 60 + date.getMinutes()) / 30));
  return new Date(date.getFullYear(), date.getMonth(), date.getDate(), 0, halfHours * 30);
}

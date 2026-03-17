export function nowIso(): string {
  return new Date().toISOString();
}

export function isWithinLastHours(timestamp: string | undefined, hours: number): boolean {
  if (!timestamp) {
    return false;
  }

  const diffMs = Date.now() - new Date(timestamp).getTime();
  return diffMs <= hours * 60 * 60 * 1000;
}

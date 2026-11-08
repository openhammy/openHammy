/** Timestamps as the sync wire carries them: ISO 8601 in UTC with microseconds, "2026-10-08T12:00:00.123000Z". */
export function timestamp(date: Date): string {
  const iso = date.toISOString()
  return `${iso.slice(0, 19)}.${iso.slice(20, 23)}000Z`
}

export type Clock = () => Date

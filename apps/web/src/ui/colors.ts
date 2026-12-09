// The system colours the Settings-style rows and charts use. Each is a token in styles/tokens.css, so it
// takes its dark value in dark mode: these are CSS colour values, for a `style` or an SVG `fill`.

export const tint = {
  orange: 'var(--tint-orange)',
  red: 'var(--tint-red)',
  pink: 'var(--tint-pink)',
  purple: 'var(--tint-purple)',
  blue: 'var(--tint-blue)',
  green: 'var(--tint-green)',
  teal: 'var(--tint-teal)',
  cyan: 'var(--tint-cyan)',
  indigo: 'var(--tint-indigo)',
  gray: 'var(--tint-gray)',
} as const

/** What each kind of row is coloured, so the same thing is the same colour on every screen (RowTint). */
export const rowTint = {
  power: tint.orange,
  goal: tint.red,
  heartRate: tint.pink,
  weight: tint.purple,
  units: tint.purple,
  riders: tint.blue,
  pro: tint.orange,
  account: tint.gray,
  password: tint.gray,
  strava: 'var(--tint-strava)',
  intervals: tint.teal,
  privacy: tint.blue,
  export: tint.green,
  danger: tint.red,
} as const

/** Each goal's colour (the domain's GoalInfo.tint, as a token so it has its dark value too). */
const goalTints: Readonly<Record<string, string>> = {
  raise_ftp: tint.orange,
  get_faster: tint.red,
  climb_better: tint.green,
  race: tint.purple,
  long_rides: tint.cyan,
  winter_fitness: tint.indigo,
  come_back: tint.pink,
}

export function goalTint(key: string): string {
  return goalTints[key] ?? tint.gray
}

// The system colours the Settings-style rows and charts use, in their light values: the web is light only.

export const tint = {
  orange: '#ff9500',
  red: '#ff3b30',
  pink: '#ff2d55',
  purple: '#af52de',
  blue: '#007aff',
  green: '#34c759',
  teal: '#30b0c7',
  indigo: '#5856d6',
  gray: '#8e8e93',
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
  strava: '#fc5200',
  privacy: tint.blue,
  export: tint.green,
  danger: tint.red,
} as const

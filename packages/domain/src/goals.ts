// The goals a rider picks (onboarding chips, Goals in Profile): their order, names, icons and colours
// as the iPhone app draws them (RiderGoal in CollectionPresentation.swift and Collections.swift).
// Stored as text, so a goal a later version adds survives a round trip through this one.

export const GOAL_PATTERN = /^[a-z_]{1,40}$/u

export function isWellFormedGoal(value: string): boolean {
  return GOAL_PATTERN.test(value)
}

export interface GoalInfo {
  readonly key: string
  readonly title: string
  /** The key of the glyph in `ui/GoalIcon`, the web counterpart of the app's SF Symbol. */
  readonly icon: 'bolt' | 'gauge' | 'mountain' | 'flag' | 'route' | 'snowflake' | 'repeat' | 'target'
  /** The system colour of the goal's icon tile (iOS light mode), the same wherever the goal is drawn. */
  readonly tint: string
}

/** In the order the onboarding chips show them. */
export const GOALS: readonly GoalInfo[] = [
  { key: 'raise_ftp', title: 'Raise my FTP', icon: 'bolt', tint: '#ff9500' },
  { key: 'get_faster', title: 'Get faster', icon: 'gauge', tint: '#ff3b30' },
  { key: 'climb_better', title: 'Climb better', icon: 'mountain', tint: '#34c759' },
  { key: 'race', title: 'Race', icon: 'flag', tint: '#af52de' },
  { key: 'long_rides', title: 'Long rides and events', icon: 'route', tint: '#32ade6' },
  { key: 'winter_fitness', title: 'Stay fit through winter', icon: 'snowflake', tint: '#5856d6' },
  { key: 'come_back', title: 'Come back after a break', icon: 'repeat', tint: '#ff2d55' },
]

export function goalInfo(key: string): GoalInfo {
  return GOALS.find((goal) => goal.key === key) ?? { key, title: key, icon: 'target', tint: '#8e8e93' }
}

/** The goals in the order onboarding shows them, "Raise my FTP, Climb better"; "Not set" for none. */
export function goalsSummary(goals: readonly string[]): string {
  const picked = GOALS.filter((goal) => goals.includes(goal.key))
  return picked.length === 0 ? 'Not set' : picked.map((goal) => goal.title).join(', ')
}

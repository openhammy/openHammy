import { ANALYSIS_TOOLS } from './analysisTools'
import { EDIT_TOOLS } from './editTools'
import { FTP_TOOLS } from './ftpTool'
import { type Tool, TOOLS } from './tools'
import { WRITE_TOOLS } from './writeTools'

/**
 * Every tool `/mcp` serves: the ones that read (including into a ride), the ones that create (a workout, a plan
 * entry, many of them in one call, a custom collection, a suggested FTP) and the ones that change or remove what the AI itself
 * made (its own workouts, plan entries and collections). This list is the whole of what an AI app can do. Nothing in
 * it reaches a ride, an FTP, a weight, heart-rate consent, Strava or a setting, and nothing in it changes what the
 * rider made.
 */
export const ALL_TOOLS: readonly Tool[] = [...TOOLS, ...ANALYSIS_TOOLS, ...WRITE_TOOLS, ...FTP_TOOLS, ...EDIT_TOOLS]

export const toolNamed = (name: string): Tool | undefined => ALL_TOOLS.find((candidate) => candidate.name === name)

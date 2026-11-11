import { type Tool, TOOLS } from './tools'
import { WRITE_TOOLS } from './writeTools'

/**
 * Every tool `/mcp` serves: the ones that read, and the four that create (a workout, a plan entry, a week of
 * them, a custom collection). This list is the whole of what an AI app can do. Nothing in it updates, moves or deletes.
 */
export const ALL_TOOLS: readonly Tool[] = [...TOOLS, ...WRITE_TOOLS]

export const toolNamed = (name: string): Tool | undefined => ALL_TOOLS.find((candidate) => candidate.name === name)

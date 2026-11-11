// The figures on a phone's Completion: the ones the ride supports are drawn as tiles, and the ones it can't
// support are named together in one line with the reason, rather than as a row of empty tiles each saying "—".
// Presentation only: every figure and every reason comes from the ride summary; nothing is worked out here.

/** One figure of the ride: its label, unit and value, or why there is no value. */
export interface CompletionFigure {
  readonly id: string
  readonly label: string
  readonly unit?: string
  readonly value: string | null
  /** The reason there is no value; null when there is one. */
  readonly note: string | null
}

/** "NP", "NP and IF", "NP, IF and TSS". */
export function listOf(labels: readonly string[]): string {
  if (labels.length <= 1) return labels.join('')
  return `${labels.slice(0, -1).join(', ')} and ${labels.at(-1)!}`
}

/** What a group of figures that share a reason is told as: "NP, IF and TSS need at least a minute of riding". */
function sentence(labels: readonly string[], note: string): string {
  const names = listOf(labels)
  const many = labels.length > 1
  switch (note) {
    case 'Ride under 1 min':
      return `${names} ${many ? 'need' : 'needs'} at least a minute of riding`
    case 'Incomplete power data':
      return `${names} ${many ? 'are' : 'is'} left out: the power data has gaps`
    case 'No power data':
      return `${names} ${many ? 'are' : 'is'} left out: no power was recorded`
    case 'No FTP on this ride':
      return `${names} ${many ? 'need' : 'needs'} an FTP, and this ride has none`
    case 'Not recorded':
      return `${names} ${many ? 'were' : 'was'} not recorded`
    default:
      return `${names}: ${note}`
  }
}

/** The figures to draw as tiles, in the order given. */
export function recordedFigures(figures: readonly CompletionFigure[]): readonly CompletionFigure[] {
  return figures.filter((figure) => figure.value !== null)
}

/** The lines for the figures that have no value, one for each reason, in the order the reasons first appear; none when every figure has one. */
export function missingFigureLines(figures: readonly CompletionFigure[]): readonly string[] {
  const reasons: string[] = []
  const labels = new Map<string, string[]>()
  for (const figure of figures) {
    if (figure.value !== null) continue
    const note = figure.note ?? 'Not recorded'
    if (!labels.has(note)) {
      reasons.push(note)
      labels.set(note, [])
    }
    labels.get(note)!.push(figure.label)
  }
  return reasons.map((note) => sentence(labels.get(note)!, note))
}

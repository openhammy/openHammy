// The workout being edited: a port of `WorkoutDraft.swift`. Structural editing keeps nested repeats
// intact: a step inside a repeat is authored once, not per repetition. Every change is one undo step;
// selecting is not.
//
// The editor lists the workout as rows in workout order, each repeat followed by its own steps one
// level deeper, then an end row (`rows`). The selection is one step (or nothing): the step the
// inspector and the chart act on.
//
// Each step and repeat also carries an identity that exists only in the draft, never in the saved
// workout: it stays with the step through moves, edits, undo and redo, so a list can tell a row that
// moved from one that was replaced. A duplicate gets new ones.
//
// A draft is mutated in place by its methods, like the Swift struct it mirrors. React state holds
// drafts immutably: call `edit(draft, (copy) => copy.insert(step))`, which changes a copy.

import { type Step, isEditable, named, repeatTimesRange, sameSteps } from './workout'

/** The step Add Step inserts: Steady, Z2, 65% of FTP, 5:00. */
export const newStep: Step = { type: 'steady', seconds: 300, target: 0.65 }

interface IdNode {
  id: number
  children: IdNode[]
}

interface Snapshot {
  readonly steps: readonly Step[]
  readonly selection: readonly number[] | null
  readonly ids: readonly IdNode[]
}

export type Row = { readonly kind: 'step'; readonly path: readonly number[] } | { readonly kind: 'end'; readonly path: readonly number[] }

export interface IdentifiedRow {
  /** "s12" for a step or a repeat's own row, "e12" for the end row of repeat 12: stable across moves, edits, undo and redo. */
  readonly id: string
  readonly row: Row
}

const samePath = (a: readonly number[], b: readonly number[]): boolean => a.length === b.length && a.every((value, i) => value === b[i])
const startsWith = (path: readonly number[], prefix: readonly number[]): boolean =>
  prefix.length <= path.length && prefix.every((value, i) => value === path[i])

const cloneIds = (nodes: readonly IdNode[]): IdNode[] => nodes.map((node) => ({ id: node.id, children: cloneIds(node.children) }))

export class WorkoutDraft {
  steps: readonly Step[]
  selection: readonly number[] | null = null
  private ids: IdNode[]
  private nextId: number
  private undoStack: Snapshot[] = []
  private redoStack: Snapshot[] = []
  /** The edit session the last change belonged to; see `replaceSelected`. */
  private coalescing: string | null = null

  /** A draft of `steps` with nothing selected. */
  constructor(steps: readonly Step[]) {
    this.steps = steps
    const counter = { value: 0 }
    this.ids = freshIDs(steps, counter)
    this.nextId = counter.value
  }

  /** A copy that can be changed without touching this draft. */
  clone(): WorkoutDraft {
    const copy = new WorkoutDraft([])
    copy.steps = this.steps
    copy.selection = this.selection
    copy.ids = cloneIds(this.ids)
    copy.nextId = this.nextId
    copy.undoStack = [...this.undoStack]
    copy.redoStack = [...this.redoStack]
    copy.coalescing = this.coalescing
    return copy
  }

  get canUndo(): boolean {
    return this.undoStack.length > 0
  }

  get canRedo(): boolean {
    return this.redoStack.length > 0
  }

  get selectedStep(): Step | null {
    return this.selection === null ? null : this.step(this.selection)
  }

  get canSave(): boolean {
    return isEditable(this.steps)
  }

  step(path: readonly number[]): Step | null {
    let list: readonly Step[] = this.steps
    for (let depth = 0; depth < path.length; depth += 1) {
      const index = path[depth]!
      const found = list[index]
      if (found === undefined) return null
      if (depth === path.length - 1) return found
      if (found.type !== 'repeat') return null
      list = found.steps
    }
    return null
  }

  /** Every step and repeat in workout order, each repeat followed by its own rows. */
  get rowPaths(): number[][] {
    return rowPaths(this.steps)
  }

  /** The rows the editor lists: `rowPaths`, with each repeat's end row after its last row. */
  get rows(): Row[] {
    return rows(this.steps)
  }

  /** `rows`, each with its identity. */
  get identifiedRows(): IdentifiedRow[] {
    const list = (steps: readonly Step[], nodes: readonly IdNode[], parent: readonly number[]): IdentifiedRow[] =>
      steps.flatMap((step, index) => {
        const node = nodes[index]!
        const path = [...parent, index]
        if (step.type !== 'repeat') return [{ id: `s${node.id}`, row: { kind: 'step', path } as Row }]
        return [
          { id: `s${node.id}`, row: { kind: 'step', path } as Row },
          ...list(step.steps, node.children, path),
          { id: `e${node.id}`, row: { kind: 'end', path } as Row },
        ]
      })
    return list(this.steps, this.ids, [])
  }

  /** The identity of the step or repeat at `path`. */
  id(path: readonly number[]): number | null {
    let nodes: readonly IdNode[] = this.ids
    for (let depth = 0; depth < path.length; depth += 1) {
      const node = nodes[path[depth]!]
      if (node === undefined) return null
      if (depth === path.length - 1) return node.id
      nodes = node.children
    }
    return null
  }

  /** The steady steps and ramps in workout order, each once (not once per repetition). */
  get stepPaths(): number[][] {
    return this.rowPaths.filter((path) => this.step(path)?.type !== 'repeat')
  }

  /** Flattened blocks belong to the selection exactly when their authored path descends from it. */
  selectionContains(sourcePath: readonly number[]): boolean {
    return this.selection !== null && startsWith(sourcePath, this.selection)
  }

  select(path: readonly number[]): void {
    if (this.step(path) !== null) {
      this.selection = path
      this.coalescing = null
    }
  }

  deselect(): void {
    this.selection = null
    this.coalescing = null
  }

  // MARK: Editing the selected step

  /**
   * Replaces the selected step. Changes made with the same `session` key one after the other (typing
   * a value one digit at a time) share one undo step; without a key every change is its own. This is
   * the web's addition: the app edits through a keypad that applies a value once.
   */
  replaceSelected(step: Step, session?: string): boolean {
    const path = this.selection
    if (path === null || path.length === 0) return false
    const index = path[path.length - 1]!
    return this.change(
      (list) => {
        editList(list, path.slice(0, -1), (siblings) => {
          siblings[index] = step
        })
      },
      session,
    )
  }

  /** Names the selected step; a blank name goes back to the name its place gives it. */
  renameSelected(name: string | undefined, session?: string): boolean {
    const step = this.selectedStep
    return step === null ? false : this.replaceSelected(named(step, name), session)
  }

  /**
   * Changes every step at `paths` with `edit` as one change, so one Undo puts them all back: what
   * setting several selected steps to a zone or a length does. Repeats and paths with no step are left
   * alone, and the selection stays where it is. Changes made with the same `session` key one after the
   * other (typing a value one digit at a time) share one undo step, as in `replaceSelected`. False when
   * nothing changed.
   */
  editSteps(paths: readonly (readonly number[])[], edit: (step: Step) => Step, session?: string): boolean {
    const edits = paths.flatMap((path): [readonly number[], Step][] => {
      const step = path.length === 0 ? null : this.step(path)
      return step === null || step.type === 'repeat' ? [] : [[path, edit(step)]]
    })
    if (edits.length === 0) return false
    return this.change((list) => {
      for (const [path, step] of edits) {
        editList(list, path.slice(0, -1), (siblings) => {
          siblings[path[path.length - 1]!] = step
        })
      }
    }, session)
  }

  /**
   * Inserts `step` right after the selected step, or at the end, and selects it. With `options`, it goes
   * right after the step or repeat at `options.after` (in its repeat, if it sits in one; at the end for
   * null or a path with nothing at it), and ends with nothing selected unless `options.selecting`, as the
   * editor's Add step and Add repeat do. Returns where it went, for the next to follow it.
   */
  insert(step: Step, options?: { readonly after: readonly number[] | null; readonly selecting: boolean }): number[] | null {
    const after = options === undefined ? this.selection : options.after
    const path = after !== null && this.step(after) !== null ? after : null
    const selecting = options === undefined || options.selecting
    const node = this.freshNode(step)
    let placed: number[] | null = null
    this.change((list, state, ids) => {
      if (path !== null && path.length > 0) {
        const index = path[path.length - 1]!
        editList(list, path.slice(0, -1), (siblings) => siblings.splice(index + 1, 0, step))
        editIDs(ids, path.slice(0, -1), (siblings) => siblings.splice(index + 1, 0, node))
        placed = [...path.slice(0, -1), index + 1]
      } else {
        list.push(step)
        ids.push(node)
        placed = [list.length - 1]
      }
      state.selection = selecting ? placed : null
    })
    return placed
  }

  /** Inserts a copy right after the selected step (a repeat with its steps) and selects the copy. */
  duplicate(): void {
    const path = this.selection
    const copy = this.selectedStep
    if (path === null || path.length === 0 || copy === null) return
    const index = path[path.length - 1]!
    const node = this.freshNode(copy)
    this.change((list, state, ids) => {
      editList(list, path.slice(0, -1), (siblings) => siblings.splice(index + 1, 0, copy))
      editIDs(ids, path.slice(0, -1), (siblings) => siblings.splice(index + 1, 0, node))
      state.selection = [...path.slice(0, -1), index + 1]
    })
  }

  /** Inserts a copy right after the step or repeat at `path`: the selection stays on the step it was on. */
  duplicateAt(path: readonly number[]): void {
    const copy = this.step(path)
    if (copy === null || path.length === 0) return
    const index = path[path.length - 1]!
    const tree = new Tree(this.steps, this.ids)
    const selectedID = this.selection === null ? null : tree.id(this.selection)
    const parentID = path.length > 1 ? tree.id(path.slice(0, -1)) : null
    const siblings = tree.childIDs(parentID)
    tree.insert(Tree.node(copy, this.freshNode(copy)), parentID, siblings[index + 1] ?? null)
    const next = tree.steps()
    const nextIDs = tree.idNodes()
    this.change((list, state, ids) => {
      list.splice(0, list.length, ...next)
      ids.splice(0, ids.length, ...nextIDs)
      state.selection = selectedID === null ? null : tree.pathOf(selectedID)
    })
  }

  /** Removes the selected step and selects the one before it (the next one when it was first). A repeat left without steps goes too. */
  delete(): void {
    if (this.selection !== null) this.deleteAt(this.selection)
  }

  /** Removes the step or repeat at `path`. A selection elsewhere stays selected; a removed one moves to the step before it. */
  deleteAt(path: readonly number[]): void {
    if (this.step(path) === null) return
    const before = this.stepPaths
    // Steps ahead of the removed one keep their order, so the one before it is found by count.
    const found = before.findIndex((candidate) => startsWith(candidate, path))
    const ahead = found < 0 ? before.length : found
    const tree = new Tree(this.steps, this.ids)
    const removesSelection = this.selection !== null && startsWith(this.selection, path)
    const selectedID = this.selection === null || removesSelection ? null : tree.id(this.selection)
    const id = tree.id(path)
    if (id === null || tree.detach(id) === null) return
    tree.prune()
    const next = tree.steps()
    const nextIDs = tree.idNodes()
    this.change((list, state, ids) => {
      list.splice(0, list.length, ...next)
      ids.splice(0, ids.length, ...nextIDs)
      if (removesSelection) {
        const after = new WorkoutDraft(next).stepPaths
        state.selection = ahead > 0 ? (after[ahead - 1] ?? null) : (after[0] ?? null)
      } else {
        state.selection = selectedID === null ? null : tree.pathOf(selectedID)
      }
    })
  }

  // MARK: Repeats

  /** Add Repeat: wraps the selected step in a Repeat ×`times` (2 unless given, kept within 1 to 20) and keeps it selected; with nothing selected, appends a repeat of one new step and selects that step. */
  addRepeat(times = 2): void {
    const count = Number.isFinite(times) ? Math.min(repeatTimesRange.max, Math.max(repeatTimesRange.min, Math.trunc(times))) : 2
    const path = this.selection
    const step = this.selectedStep
    if (path !== null && path.length > 0 && step !== null) {
      if (step.type === 'repeat') return
      const index = path[path.length - 1]!
      const group = this.freshID()
      this.change((list, state, ids) => {
        editList(list, path.slice(0, -1), (siblings) => {
          siblings[index] = { type: 'repeat', times: count, steps: [step] }
        })
        // The step keeps its identity inside the new repeat.
        editIDs(ids, path.slice(0, -1), (siblings) => {
          siblings[index] = { id: group, children: [siblings[index]!] }
        })
        state.selection = [...path, 0]
      })
    } else {
      const repeated: Step = { type: 'repeat', times: count, steps: [newStep] }
      const group = this.freshNode(repeated)
      this.change((list, state, ids) => {
        list.push(repeated)
        ids.push(group)
        state.selection = [list.length - 1, 0]
      })
    }
  }

  /** Sets the repetitions of the repeat at `path`, within the 1 to 20 the editor offers. */
  setRepeatTimes(path: readonly number[], times: number): boolean {
    const step = this.step(path)
    if (step === null || step.type !== 'repeat' || path.length === 0) return false
    const index = path[path.length - 1]!
    const clamped = Math.min(repeatTimesRange.max, Math.max(repeatTimesRange.min, Math.trunc(times)))
    if (!Number.isFinite(clamped) || clamped === step.times) return false
    return this.change((list) => {
      editList(list, path.slice(0, -1), (siblings) => {
        siblings[index] = { type: 'repeat', times: clamped, steps: step.steps }
      })
    })
  }

  /** Ungroup: the repeat at `path` goes and its steps stay, once, where it was. */
  ungroup(path: readonly number[]): void {
    if (this.step(path)?.type !== 'repeat') return
    const tree = new Tree(this.steps, this.ids)
    const selectedID = this.selection === null ? null : tree.id(this.selection)
    const id = tree.id(path)
    if (id === null) return
    tree.dissolve(id)
    const next = tree.steps()
    const nextIDs = tree.idNodes()
    this.change((list, state, ids) => {
      list.splice(0, list.length, ...next)
      ids.splice(0, ids.length, ...nextIDs)
      state.selection = selectedID === null ? null : tree.pathOf(selectedID)
    })
  }

  // MARK: Reordering

  /**
   * Moves the step or repeat at `source` so it lands in the gap before row `gap` of `rows`
   * (`rows.length` is the end), the way a dragged row is dropped. Where it lands depends on the row
   * above the gap alone:
   * - under a repeat's row, it becomes that repeat's first step;
   * - under a step, it goes right after that step, in the same repeat;
   * - under a repeat's end row, it goes right after that repeat;
   * - at the top, it goes first.
   *
   * A repeat isn't put under another repeat's row, so two repeats swap rather than one swallowing the
   * other; it can still go between another repeat's steps or above its end row. Right above or below
   * its own rows changes nothing. A repeat emptied by the move goes, and the selected step stays
   * selected wherever it ends up.
   */
  moveToGap(source: readonly number[], gap: number): boolean {
    const destination = this.destination(source, gap)
    if (destination === null) return false
    return this.moveInto(source, destination.parent, destination.index)
  }

  /** Where `moveToGap` puts `source`: the parent repeat's path ([] for the top level) and the index among that parent's current children it goes before. Null when the gap is where `source` already is or inside it. */
  destination(source: readonly number[], gap: number): { parent: number[]; index: number } | null {
    const all = this.rows
    if (this.step(source) === null || !Number.isInteger(gap) || gap < 0 || gap > all.length) return null
    const first = all.findIndex((row) => row.kind === 'step' && samePath(row.path, source))
    if (first < 0) return null
    // Its own rows, and the gaps right above and below them, are where it already is.
    const span = all.filter((row) => startsWith(row.path, source)).length
    if (gap >= first && gap <= first + span) return null
    const above = gap > 0 ? all[gap - 1]! : null
    if (above === null) return { parent: [], index: 0 }
    if (above.kind === 'end') return { parent: above.path.slice(0, -1), index: above.path[above.path.length - 1]! + 1 }
    if (this.step(above.path)?.type !== 'repeat') {
      return { parent: above.path.slice(0, -1), index: above.path[above.path.length - 1]! + 1 }
    }
    // Under another repeat's row only steps join; a repeat there would be swallowed.
    if (this.step(source)?.type === 'repeat' && !samePath(above.path, source.slice(0, -1))) return null
    return { parent: [...above.path], index: 0 }
  }

  /** Moves the step at `source` onto the repeat at `target`: it becomes the repeat's last step. Nothing happens when `source` is a repeat or missing, when `target` is no repeat, or when `source` already is the repeat's last step. */
  moveOntoRepeat(source: readonly number[], target: readonly number[]): boolean {
    const step = this.step(source)
    if (step === null || step.type === 'repeat') return false
    const repeatStep = this.step(target)
    if (repeatStep === null || repeatStep.type !== 'repeat') return false
    return this.moveInto(source, target, repeatStep.steps.length)
  }

  /** Moves the step or repeat at `source` into the repeat at `parent` ([] for the top level), before its child `index` as the workout stands now. */
  moveInto(source: readonly number[], parent: readonly number[], index: number): boolean {
    if (this.step(source) === null || startsWith(parent, source)) return false
    if (parent.length > 0 && this.step(parent)?.type !== 'repeat') return false
    const tree = new Tree(this.steps, this.ids)
    const selectedID = this.selection === null ? null : tree.id(this.selection)
    const movedID = tree.id(source)
    if (movedID === null) return false
    const parentID = parent.length === 0 ? null : tree.id(parent)
    const siblings = tree.childIDs(parentID)
    if (!Number.isInteger(index) || index < 0 || index > siblings.length) return false
    // Inserting before the moved step itself means "where it is".
    const beforeID = siblings.slice(index).find((id) => id !== movedID) ?? null
    const node = tree.detach(movedID)
    if (node === null) return false
    tree.insert(node, parentID, index < siblings.length ? beforeID : null)
    tree.prune()
    const next = tree.steps()
    const nextIDs = tree.idNodes()
    return this.change((list, state, ids) => {
      list.splice(0, list.length, ...next)
      ids.splice(0, ids.length, ...nextIDs)
      state.selection = selectedID === null ? null : tree.pathOf(selectedID)
    })
  }

  /** Moves the step at `path` one gap up (a negative `offset`) or down, as dragging it past its neighbour would. False when the step is not a row or the move is not possible. */
  moveRow(path: readonly number[], offset: number): boolean {
    const index = this.rows.findIndex((row) => row.kind === 'step' && samePath(row.path, path))
    if (index < 0) return false
    return this.moveToGap(path, offset < 0 ? index - 1 : index + 2)
  }

  /** The repeats the step at `path` could go into: every repeat but the one it already ends, with the repeat's count. A repeat goes into none. */
  repeatTargets(path: readonly number[]): { path: number[]; times: number }[] {
    if (this.step(path)?.type === 'repeat') return []
    return this.rowPaths.flatMap((target) => {
      const step = this.step(target)
      if (step === null || step.type !== 'repeat') return []
      if (startsWith(target, path)) return []
      if (samePath(path.slice(0, -1), target) && path[path.length - 1] === step.steps.length - 1) return []
      return [{ path: target, times: step.times }]
    })
  }

  // MARK: Undo

  undo(): void {
    this.coalescing = null
    const last = this.undoStack.pop()
    if (last === undefined) return
    this.redoStack.push(this.snapshot())
    this.restore(last)
  }

  redo(): void {
    this.coalescing = null
    const last = this.redoStack.pop()
    if (last === undefined) return
    this.undoStack.push(this.snapshot())
    this.restore(last)
  }

  // MARK: Reading the draft

  /** Whether Cancel has anything to discard: the steps or the name differ from how the editor opened. */
  hasChanges(original: readonly Step[], name: string, initialName: string): boolean {
    return !sameSteps(this.steps, original) || name !== initialName
  }

  /** "Step 2 of 4 · in Repeat ×3": where the step at `path` sits among the workout's steps. */
  placeText(path: readonly number[]): string {
    const all = this.stepPaths
    const found = all.findIndex((candidate) => samePath(candidate, path))
    let place = `Step ${(found < 0 ? 0 : found) + 1} of ${all.length}`
    if (path.length > 1) {
      const parent = this.step(path.slice(0, -1))
      if (parent?.type === 'repeat') place += ` · in Repeat ×${parent.times}`
    }
    return place
  }

  // MARK: Internals

  private snapshot(): Snapshot {
    return { steps: this.steps, selection: this.selection, ids: cloneIds(this.ids) }
  }

  private restore(snapshot: Snapshot): void {
    this.steps = snapshot.steps
    this.selection = snapshot.selection
    this.ids = cloneIds(snapshot.ids)
  }

  /**
   * A change to the steps, the selection and the identities. Identities that no longer fit the steps'
   * shape (an edit that turned a step into a repeat) are made anew. Nothing happens when the steps stay
   * as they are or the result can't be saved.
   */
  private change(
    edit: (list: Step[], state: { selection: readonly number[] | null }, ids: IdNode[]) => void,
    session?: string,
  ): boolean {
    const next: Step[] = [...this.steps]
    const state = { selection: this.selection }
    const nextIDs = cloneIds(this.ids)
    edit(next, state, nextIDs)
    if (sameSteps(next, this.steps) || !(next.length === 0 || isEditable(next))) return false
    let ids = nextIDs
    if (!fits(ids, next)) {
      const counter = { value: this.nextId }
      ids = freshIDs(next, counter)
      this.nextId = counter.value
    }
    // A change in the session of the one before it (and with something to undo) amends that undo step.
    const continuing = session !== undefined && session === this.coalescing && this.undoStack.length > 0
    if (!continuing) {
      this.undoStack.push(this.snapshot())
      if (this.undoStack.length > 80) this.undoStack.shift()
    }
    this.coalescing = session ?? null
    this.redoStack = []
    this.steps = next
    this.selection = state.selection
    this.ids = ids
    return true
  }

  private freshID(): number {
    this.nextId += 1
    return this.nextId
  }

  /** Identities for `step` and everything inside it. */
  private freshNode(step: Step): IdNode {
    const counter = { value: this.nextId }
    const node = freshIDs([step], counter)[0]!
    this.nextId = counter.value
    return node
  }
}

/** Changes a copy of `draft` and returns it, for React state that must not be mutated. */
export function edit(draft: WorkoutDraft, change: (copy: WorkoutDraft) => void): WorkoutDraft {
  const copy = draft.clone()
  change(copy)
  return copy
}

function rows(steps: readonly Step[], parent: readonly number[] = []): Row[] {
  return steps.flatMap((step, index): Row[] => {
    const path = [...parent, index]
    if (step.type === 'repeat') return [{ kind: 'step', path }, ...rows(step.steps, path), { kind: 'end', path }]
    return [{ kind: 'step', path }]
  })
}

function rowPaths(steps: readonly Step[], parent: readonly number[] = []): number[][] {
  return steps.flatMap((step, index): number[][] => {
    const path = [...parent, index]
    if (step.type === 'repeat') return [path, ...rowPaths(step.steps, path)]
    return [path]
  })
}

/** Runs `change` on the list that holds the children of the repeat at `parent` ([] is the top level). */
function editList(list: Step[], parent: readonly number[], change: (siblings: Step[]) => void): void {
  const index = parent[0]
  if (index === undefined) {
    change(list)
    return
  }
  const step = list[index]
  if (step === undefined || step.type !== 'repeat') return
  const children = [...step.steps]
  editList(children, parent.slice(1), change)
  list[index] = { type: 'repeat', times: step.times, steps: children }
}

function editIDs(list: IdNode[], parent: readonly number[], change: (siblings: IdNode[]) => void): void {
  const index = parent[0]
  if (index === undefined) {
    change(list)
    return
  }
  const node = list[index]
  if (node === undefined) return
  editIDs(node.children, parent.slice(1), change)
}

function freshIDs(steps: readonly Step[], counter: { value: number }): IdNode[] {
  return steps.map((step) => {
    counter.value += 1
    const id = counter.value
    return { id, children: step.type === 'repeat' ? freshIDs(step.steps, counter) : [] }
  })
}

/** Whether `nodes` has the shape of `steps`: one node per step, children only for repeats. */
function fits(nodes: readonly IdNode[], steps: readonly Step[]): boolean {
  if (nodes.length !== steps.length) return false
  return steps.every((step, index) => {
    const node = nodes[index]!
    return step.type === 'repeat' ? fits(node.children, step.steps) : node.children.length === 0
  })
}

// MARK: The tree

type Node =
  | { kind: 'step'; step: Step; id: number }
  | { kind: 'group'; times: number; children: Node[]; id: number }

/**
 * The workout as a tree whose nodes keep an identity while they move, so a change that reorders steps
 * can still say where a given step ended up.
 */
class Tree {
  nodes: Node[]

  /** The tree of `steps`, each node with the identity `ids` gives it. */
  constructor(steps: readonly Step[], ids: readonly IdNode[]) {
    this.nodes = Tree.build(steps, ids)
  }

  /** A node for `copy` with the identities in `ids`. */
  static node(copy: Step, ids: IdNode): Node {
    return Tree.build([copy], [ids])[0]!
  }

  private static build(steps: readonly Step[], ids: readonly IdNode[]): Node[] {
    return steps.map((step, index): Node => {
      const node = ids[index]!
      if (step.type === 'repeat') return { kind: 'group', times: step.times, children: Tree.build(step.steps, node.children), id: node.id }
      return { kind: 'step', step, id: node.id }
    })
  }

  idNodes(): IdNode[] {
    const convert = (nodes: readonly Node[]): IdNode[] =>
      nodes.map((node) => ({ id: node.id, children: node.kind === 'group' ? convert(node.children) : [] }))
    return convert(this.nodes)
  }

  steps(): Step[] {
    const convert = (nodes: readonly Node[]): Step[] =>
      nodes.map((node): Step => (node.kind === 'group' ? { type: 'repeat', times: node.times, steps: convert(node.children) } : node.step))
    return convert(this.nodes)
  }

  id(path: readonly number[]): number | null {
    let list: readonly Node[] = this.nodes
    for (let depth = 0; depth < path.length; depth += 1) {
      const node = list[path[depth]!]
      if (node === undefined) return null
      if (depth === path.length - 1) return node.id
      if (node.kind !== 'group') return null
      list = node.children
    }
    return null
  }

  pathOf(id: number): number[] | null {
    const find = (nodes: readonly Node[], prefix: readonly number[]): number[] | null => {
      for (let index = 0; index < nodes.length; index += 1) {
        const node = nodes[index]!
        if (node.id === id) return [...prefix, index]
        if (node.kind === 'group') {
          const found = find(node.children, [...prefix, index])
          if (found !== null) return found
        }
      }
      return null
    }
    return find(this.nodes, [])
  }

  /** The ids of the children of group `parent`, or of the top level for null. */
  childIDs(parent: number | null): number[] {
    if (parent === null) return this.nodes.map((node) => node.id)
    const find = (nodes: readonly Node[]): number[] | null => {
      for (const node of nodes) {
        if (node.kind !== 'group') continue
        if (node.id === parent) return node.children.map((child) => child.id)
        const found = find(node.children)
        if (found !== null) return found
      }
      return null
    }
    return find(this.nodes) ?? []
  }

  /** Takes the node `id` out of the tree, leaving an emptied group in place. */
  detach(id: number): Node | null {
    let found: Node | null = null
    const remove = (nodes: Node[]): void => {
      const index = nodes.findIndex((node) => node.id === id)
      if (index >= 0) {
        found = nodes.splice(index, 1)[0]!
        return
      }
      for (const node of nodes) {
        if (node.kind !== 'group') continue
        remove(node.children)
        if (found !== null) return
      }
    }
    remove(this.nodes)
    return found
  }

  /** Puts `node` among the children of group `parent` (the top level for null), before the child `before`, or last. */
  insert(node: Node, parent: number | null, before: number | null): void {
    const place = (nodes: Node[]): void => {
      const at = before === null ? -1 : nodes.findIndex((candidate) => candidate.id === before)
      nodes.splice(at < 0 ? nodes.length : at, 0, node)
    }
    if (parent === null) {
      place(this.nodes)
      return
    }
    const descend = (nodes: Node[]): boolean => {
      for (const candidate of nodes) {
        if (candidate.kind !== 'group') continue
        if (candidate.id === parent) {
          place(candidate.children)
          return true
        }
        if (descend(candidate.children)) return true
      }
      return false
    }
    descend(this.nodes)
  }

  /** Replaces group `id` by its children, once. */
  dissolve(id: number): void {
    const expand = (nodes: readonly Node[]): Node[] =>
      nodes.flatMap((node): Node[] => {
        if (node.kind !== 'group') return [node]
        if (node.id === id) return expand(node.children)
        return [{ ...node, children: expand(node.children) }]
      })
    this.nodes = expand(this.nodes)
  }

  /** Removes groups left without children, at any depth. */
  prune(): void {
    const prune = (nodes: readonly Node[]): Node[] =>
      nodes.flatMap((node): Node[] => {
        if (node.kind !== 'group') return [node]
        const kept = prune(node.children)
        return kept.length === 0 ? [] : [{ ...node, children: kept }]
      })
    this.nodes = prune(this.nodes)
  }
}

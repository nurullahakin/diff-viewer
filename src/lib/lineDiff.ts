import type { Monaco, MonacoDiffEditor } from '@monaco-editor/react'

// Minimal shapes of the Monaco internals used here (checked against monaco-editor 0.55.1).
type LineRange = {
  startLineNumber: number
  endLineNumberExclusive: number
  isEmpty: boolean
}
type LineRangeCtor = new (start: number, endExclusive: number) => LineRange
type RangeMapping = { originalRange: unknown; modifiedRange: unknown }
type RangeMappingCtor = new (originalRange: unknown, modifiedRange: unknown) => RangeMapping
type Change = { original: LineRange; modified: LineRange; toRangeMapping(): RangeMapping }
type ChangeCtor = new (original: LineRange, modified: LineRange, innerChanges: undefined) => Change
type DiffResult = { changes: Change[] }
type DiffProvider = {
  computeDiff(original: unknown, modified: unknown, options: object, token: unknown): Promise<DiffResult>
}
type DiffProviderFactory = {
  createDiffProvider(options: { diffAlgorithm?: unknown }): DiffProvider
}

/** Turns "these lines became those lines" into a removal followed by an addition. */
function splitChange(change: Change): Change[] {
  const { original, modified } = change
  if (original.isEmpty || modified.isEmpty) return [change]

  const Range = original.constructor as LineRangeCtor
  const Mapping = change.constructor as ChangeCtor
  const { startLineNumber: modStart } = modified
  const { endLineNumberExclusive: origEnd } = original
  return [
    new Mapping(original, new Range(modStart, modStart), undefined),
    new Mapping(new Range(origEnd, origEnd), modified, undefined),
  ]
}

/**
 * The revert button in the gutter needs a text range per change. Monaco throws when only one side
 * starts at line 1, which its own diffs never do but a split first change does.
 */
function allowSplitAtFirstLine(change: Change, monaco: Monaco) {
  const proto = Object.getPrototypeOf(change) as Change
  if (Object.hasOwn(proto, 'toRangeMapping')) return

  const toRangeMapping = proto.toRangeMapping
  const toRange = (lines: LineRange) =>
    new monaco.Range(lines.startLineNumber, 1, lines.endLineNumberExclusive, 1)
  proto.toRangeMapping = function (this: Change) {
    const { original, modified } = this
    const onlyOneAtTop = (original.startLineNumber === 1) !== (modified.startLineNumber === 1)
    if (!onlyOneAtTop) return toRangeMapping.call(this)

    // Borrow Monaco's own class from a mapping it can convert.
    const Range = original.constructor as LineRangeCtor
    const empty = { original: new Range(1, 1), modified: new Range(1, 1) }
    const Mapping = toRangeMapping.call(empty as Change).constructor as RangeMappingCtor
    return new Mapping(toRange(original), toRange(modified))
  }
}

/**
 * Makes `diffAlgorithm: 'legacy'` compare whole lines: a line is either in both texts or in one.
 * Legacy because it only matches equal lines; 'advanced' can pair similar ones instead.
 *
 * Monaco has no public hook for this. If its internals change, you get the plain legacy diff.
 */
export function enableWholeLineDiff(editor: MonacoDiffEditor, monaco: Monaco) {
  const model = editor.getModel()
  if (!model) return

  const viewModel = editor.createViewModel(model)
  const factory = (viewModel as unknown as { _diffProviderFactoryService?: DiffProviderFactory })
    ._diffProviderFactoryService
  viewModel.dispose()
  if (!factory?.createDiffProvider) {
    console.warn('Whole-line diff is unavailable in this Monaco version.')
    return
  }

  const createDiffProvider = factory.createDiffProvider.bind(factory)
  const createWholeLineProvider = (options: { diffAlgorithm?: unknown }) => {
    const provider = createDiffProvider(options)
    if (options.diffAlgorithm !== 'legacy') return provider

    const computeDiff = provider.computeDiff.bind(provider)
    provider.computeDiff = async (original, modified, diffOptions, token) => {
      // Monaco's result cache ignores the algorithm but not the options; the extra key keeps
      // the two modes from getting each other's cached result.
      const result = await computeDiff(original, modified, { ...diffOptions, wholeLines: true }, token)
      if (result.changes.length > 0) allowSplitAtFirstLine(result.changes[0], monaco)
      return { ...result, changes: result.changes.flatMap(splitChange) }
    }
    return provider
  }
  // The factory is a lazy proxy that caches methods on first read, so assignment has no effect.
  Object.defineProperty(factory, 'createDiffProvider', {
    value: createWholeLineProvider,
    configurable: true,
    writable: true,
  })
}

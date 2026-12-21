/**
 * Find-in-page.
 *
 * Main collects matches by running a script inside the page.
 * The script walks text nodes, turns matches into `Range`s
 * and registers them with the CSS Custom Highlights API,
 * so every occurrence is painted without mutating the DOM.
 */
import { Effect } from "effect"
import type { WebContents, WebFrameMain } from "electron"

import type { FindQuery, FindStatus } from "../../shared/protocol"
import type { ViewHandle } from "./host"
import type { Overlays } from "./overlays"

/** The largest number of highlights one page keeps: a pathological page must not tank the renderer. */
export const MAX_HIGHLIGHTS = 10_000

/** `RegExp` metacharacters, escaped so a literal find never acts as a pattern. */
export const escapeRegExp = (literal: string): string =>
    literal.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")

/** Result of compiling a find: either a ready global `RegExp` or the error message. */
export type BuiltFindRegExp =
    | { readonly ok: true; readonly regExp: RegExp }
    | { readonly ok: false; readonly error: string }

/**
 * Compile a find query into a global `RegExp`.
 *
 * Case folding uses the `i` flag unless case is sensitive;
 * whole-word matches use lookaround,
 * so the check works even at the edges of a text node
 * (`\b` also would, but lookaround handles queries that begin or end with a non-word character).
 * An invalid pattern is an expected answer, not a throw.
 */
export const buildFindRegExp = (find: FindQuery): BuiltFindRegExp => {
    const source = find.regex ? find.query : escapeRegExp(find.query)
    if (source.length === 0) return { ok: false, error: "" }
    const pattern = find.wholeWord ? `(?<!\\w)(?:${source})(?!\\w)` : source
    const flags = find.caseSensitive ? "g" : "gi"
    try {
        return { ok: true, regExp: new RegExp(pattern, flags) }
    } catch (error) {
        return { ok: false, error: error instanceof Error ? error.message : String(error) }
    }
}

type FrameArgs =
    | { readonly op: "clear" }
    | { readonly op: "info" }
    | { readonly op: "activate"; readonly localActive: number; readonly scroll: boolean }
    | ({ readonly op: "search"; readonly max: number } & FindQuery)

/** Runs in each frame, so it must not depend on imports or variables outside this function. */
const findInFrame = (args: FrameArgs): { total: number; error: string | null } => {
    const state: { ranges: Range[]; active: number } = Reflect.get(window, "__arborFind") ?? {
        ranges: [],
        active: -1,
    }
    Reflect.set(window, "__arborFind", state)
    const highlight = "arbor-find"
    const activeHighlight = "arbor-find-active"

    const clearHighlights = (): void => {
        try {
            CSS.highlights.delete(highlight)
        } catch {
            // The Custom Highlights API may be unavailable in this frame.
        }
        try {
            CSS.highlights.delete(activeHighlight)
        } catch {
            // The Custom Highlights API may be unavailable in this frame.
        }
    }
    const ensureStyles = (): void => {
        if (document.getElementById("arbor-find-style")) return
        const style = document.createElement("style")
        style.id = "arbor-find-style"
        style.textContent =
            "::highlight(arbor-find) { background: #fff176; color: inherit; }" +
            "::highlight(arbor-find-active) { background: #ff9800; color: #111; }"
        ;(document.head ?? document.documentElement)?.appendChild(style)
    }
    const scrollTo = (range: Range): void => {
        try {
            range.startContainer.parentElement?.scrollIntoView({
                block: "center",
                inline: "nearest",
                behavior: "auto",
            })
        } catch {
            // A page can remove the range while it is being activated.
        }
    }

    if (args.op === "clear") {
        clearHighlights()
        try {
            document.getElementById("arbor-find-style")?.remove()
        } catch {
            // Ignore DOM errors in non-HTML frames.
        }
        state.ranges = []
        state.active = -1
        return { total: 0, error: null }
    }
    if (args.op === "info") return { total: state.ranges.length, error: null }
    if (args.op === "activate") {
        const local = args.localActive
        if (local < 0 || local >= state.ranges.length) {
            try {
                CSS.highlights.delete(activeHighlight)
            } catch {
                // The Custom Highlights API may be unavailable in this frame.
            }
            state.active = -1
        } else {
            if (!document.documentElement) return { total: 0, error: null }
            ensureStyles()
            try {
                CSS.highlights.set(activeHighlight, new Highlight(state.ranges[local]))
            } catch {
                // The Custom Highlights API may be unavailable in this frame.
            }
            state.active = local
            if (args.scroll) scrollTo(state.ranges[local])
        }
        return { total: state.ranges.length, error: null }
    }

    clearHighlights()
    state.ranges = []
    state.active = -1
    if (!args.query) return { total: 0, error: null }

    const escapeRe = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
    const source = args.regex ? args.query : escapeRe(args.query)
    const pattern = args.wholeWord ? `(?<!\\w)(?:${source})(?!\\w)` : source
    const flags = args.caseSensitive ? "g" : "gi"
    let re: RegExp
    try {
        re = new RegExp(pattern, flags)
    } catch (error) {
        return { total: 0, error: error instanceof Error ? error.message : String(error) }
    }

    if (!document.documentElement) return { total: 0, error: null }
    ensureStyles()
    const walker = document.createTreeWalker(document.documentElement, NodeFilter.SHOW_TEXT, {
        acceptNode: (node) => {
            const parent = node.parentElement
            if (!parent) return NodeFilter.FILTER_REJECT
            const tag = parent.tagName
            if (
                tag === "SCRIPT" ||
                tag === "STYLE" ||
                tag === "NOSCRIPT" ||
                tag === "IFRAME" ||
                tag === "TEMPLATE"
            )
                return NodeFilter.FILTER_REJECT
            return node.nodeValue && node.nodeValue.length > 0
                ? NodeFilter.FILTER_ACCEPT
                : NodeFilter.FILTER_REJECT
        },
    })

    let node: Node | null
    while ((node = walker.nextNode()) && state.ranges.length < args.max) {
        const text = node.nodeValue
        if (text === null) continue
        re.lastIndex = 0
        let match: RegExpExecArray | null
        while ((match = re.exec(text)) !== null) {
            if (state.ranges.length >= args.max) break
            const at = match.index
            const length = match[0].length
            if (length === 0) {
                re.lastIndex = at + 1
                continue
            }
            const range = document.createRange()
            range.setStart(node, at)
            range.setEnd(node, at + length)
            // Hidden text has no boxes: Chrome does not count it either.
            if (range.getClientRects().length === 0) continue
            state.ranges.push(range)
        }
    }
    if (state.ranges.length > 0) {
        try {
            CSS.highlights.set(highlight, new Highlight(...state.ranges))
        } catch {
            // The Custom Highlights API may be unavailable in this frame.
        }
    }
    return { total: state.ranges.length, error: null }
}

interface FrameResult {
    readonly total: number
    readonly error: string | null
}

/** Every frame of a page, main frame first. */
export const framesOf = (webContents: WebContents): WebFrameMain[] =>
    webContents.isDestroyed() || !webContents.mainFrame ? [] : webContents.mainFrame.framesInSubtree

const runInFrame = async (frame: WebFrameMain, args: FrameArgs): Promise<FrameResult> => {
    try {
        const value = await frame.executeJavaScript(
            `(${findInFrame.toString()})(${JSON.stringify(args)})`,
            false,
        )
        if (typeof value !== "object" || value === null) return { total: 0, error: null }
        const result = value as { total?: unknown; error?: unknown }
        return {
            total: typeof result.total === "number" ? result.total : 0,
            error: typeof result.error === "string" ? result.error : null,
        }
    } catch {
        return { total: 0, error: null }
    }
}

const EMPTY_STATUS: FindStatus = { total: 0, activeIndex: -1, error: null }

const runInFrames = (
    frames: ReadonlyArray<WebFrameMain>,
    args: FrameArgs,
): Promise<FrameResult[]> => Promise.all(frames.map((frame) => runInFrame(frame, args)))

/** Run the page script over every frame (a dead frame counts as zero). */
const runInAllFrames = (webContents: WebContents, args: FrameArgs): Promise<FrameResult[]> =>
    runInFrames(framesOf(webContents), args)

/**
 * Per-`WebContents` find queue and generation counter.
 *
 * Searches and steps execute across multiple async hops (`search`/`info` then `activate`),
 * so without serialization a clear on tab switch or a newer search can race
 * with an in-flight operation and leave stale highlights painted on the page.
 */
interface ContentsFindState {
    generation: number
    tail: Promise<void>
}

const findStates = new WeakMap<WebContents, ContentsFindState>()

const stateFor = (webContents: WebContents): ContentsFindState => {
    let state = findStates.get(webContents)
    if (!state) {
        state = { generation: 0, tail: Promise.resolve() }
        findStates.set(webContents, state)
    }
    return state
}

const enqueue = <T>(
    webContents: WebContents,
    work: (generation: number, state: ContentsFindState) => Promise<T>,
): Promise<T> => {
    const state = stateFor(webContents)
    const generation = ++state.generation
    const previous = state.tail
    const result = (async () => {
        await previous
        return work(generation, state)
    })()
    state.tail = (async () => {
        try {
            await result
        } catch {
            // Keep the queue moving even if a frame operation ever rejects.
        }
    })()
    return result
}

const waitForPending = (webContents: WebContents): Promise<void> =>
    findStates.get(webContents)?.tail ?? Promise.resolve()

/** Highlight every match of `query` and report the first one as active. */
export const runFindSearch = (webContents: WebContents, find: FindQuery): Promise<FindStatus> =>
    enqueue(webContents, async (generation, state) => {
        if (generation !== state.generation || webContents.isDestroyed()) return EMPTY_STATUS
        if (find.query.length === 0) {
            await runInAllFrames(webContents, { op: "clear" })
            return EMPTY_STATUS
        }
        const compiled = buildFindRegExp(find)
        if (!compiled.ok) {
            await runInAllFrames(webContents, { op: "clear" })
            return { total: 0, activeIndex: -1, error: compiled.error }
        }
        const args: FrameArgs = {
            op: "search",
            query: find.query,
            caseSensitive: find.caseSensitive,
            wholeWord: find.wholeWord,
            regex: find.regex,
            max: MAX_HIGHLIGHTS,
        }
        const frames = framesOf(webContents)
        const results = await runInFrames(frames, args)
        if (generation !== state.generation || webContents.isDestroyed()) return EMPTY_STATUS
        const error = results.find((result) => result.error !== null)?.error ?? null
        if (error !== null) {
            await runInFrames(frames, { op: "clear" })
            return { total: 0, activeIndex: -1, error }
        }
        const total = results.reduce((sum, result) => sum + result.total, 0)
        if (total === 0) return { ...EMPTY_STATUS }
        // The first match over all frames is the active one: activate only its frame.
        const activeIndex = 0
        await activateGlobal(
            frames,
            results.map((result) => result.total),
            activeIndex,
        )
        if (generation !== state.generation) return EMPTY_STATUS
        return { total, activeIndex, error: null }
    })

/** Move the active match forward (or backward) and scroll to it. */
export const runFindStep = (
    webContents: WebContents,
    current: FindStatus,
    forward: boolean,
): Promise<FindStatus> => {
    if (current.total <= 0 || current.activeIndex < 0) return Promise.resolve(current)
    const next = forward
        ? (current.activeIndex + 1) % current.total
        : (current.activeIndex - 1 + current.total) % current.total
    return enqueue(webContents, async (generation, state) => {
        if (generation !== state.generation || webContents.isDestroyed()) return EMPTY_STATUS
        const frames = framesOf(webContents)
        const infos = await runInFrames(frames, { op: "info" })
        if (generation !== state.generation || webContents.isDestroyed()) return EMPTY_STATUS
        if (infos.length === 0) return { ...current, activeIndex: next }
        const totals = infos.map((info) => info.total)
        const total = totals.reduce((sum, entry) => sum + entry, 0)
        if (total === 0) return EMPTY_STATUS
        // The caller stepped against the old total: clamp when the page shrank meanwhile.
        const activeIndex = next % total
        await activateGlobal(frames, totals, activeIndex)
        if (generation !== state.generation) return EMPTY_STATUS
        return { total, activeIndex, error: null }
    })
}

/** Remove every highlight in every frame. */
export const runFindClear = (webContents: WebContents): Promise<void> =>
    enqueue(webContents, async () => {
        if (webContents.isDestroyed()) return
        await runInAllFrames(webContents, { op: "clear" })
    })

const activateGlobal = async (
    frames: ReadonlyArray<WebFrameMain>,
    totals: ReadonlyArray<number>,
    activeIndex: number,
): Promise<void> => {
    let offset = 0
    const activations = frames.map((frame, index) => {
        const frameTotal = totals[index] ?? 0
        const localActive =
            activeIndex >= offset && activeIndex < offset + frameTotal ? activeIndex - offset : -1
        offset += frameTotal
        return runInFrame(frame, { op: "activate", localActive, scroll: localActive >= 0 })
    })
    await Promise.all(activations)
}

export interface FindController {
    /** Open the find bar on the active tab. */
    readonly open: () => Effect.Effect<void>
    /** Search the active tab while the find bar is open. */
    readonly search: (find: FindQuery) => Effect.Effect<FindStatus>
    /** Move the active match forward or backward while the find bar is open. */
    readonly step: (forward: boolean) => Effect.Effect<FindStatus>
    /** Close the find bar (Esc / close button): clear highlights and refocus the active page. */
    readonly close: () => Effect.Effect<void>
    /** Close the find bar and clear any highlighted pages when the shown tab changes. */
    readonly leaveTab: (previous?: WebContents) => Effect.Effect<void>
}

/**
 * Coordinates find-in-page across tab switches, bar closes, and concurrent searches.
 *
 * Tracks every `WebContents` that has received a find request
 * so leaving a tab or closing the bar always clears highlights,
 * even if a search was in flight or raced a tab switch.
 */
export const makeFind = (deps: {
    readonly activeView: Effect.Effect<ViewHandle | undefined>
    readonly overlays: Overlays
}): FindController => {
    const { activeView, overlays } = deps
    const highlighted = new Set<WebContents>()
    let activeTarget: WebContents | null = null
    let lastStatus: FindStatus = EMPTY_STATUS
    let session = 0
    let requestSeq = 0

    const clearAll = (extra?: WebContents): Effect.Effect<void> => {
        const targets = new Set(highlighted)
        highlighted.clear()
        if (extra) targets.add(extra)
        activeTarget = null
        lastStatus = EMPTY_STATUS
        const live = [...targets].filter((wc) => !wc.isDestroyed())
        if (live.length === 0) return Effect.void
        return Effect.promise(async () => {
            await Promise.all(live.map((wc) => runFindClear(wc)))
        })
    }

    return {
        open: () => Effect.sync(() => overlays.showFindBar()),
        search: (find) =>
            Effect.gen(function* () {
                const view = yield* activeView
                if (!overlays.findBarOpen() || !view || view.webContents.isDestroyed()) {
                    return EMPTY_STATUS
                }
                const currentSession = session
                const seq = ++requestSeq
                const wc = view.webContents
                highlighted.add(wc)
                const status = yield* Effect.promise(() => runFindSearch(wc, find))
                if (currentSession !== session || !overlays.findBarOpen()) {
                    return EMPTY_STATUS
                }
                const currentView = yield* activeView
                if (currentView?.webContents !== wc) {
                    highlighted.delete(wc)
                    yield* Effect.promise(() => runFindClear(wc))
                    return EMPTY_STATUS
                }
                if (seq === requestSeq) {
                    activeTarget = wc
                    lastStatus = status
                }
                return status
            }),
        step: (forward) =>
            Effect.gen(function* () {
                const view = yield* activeView
                if (!overlays.findBarOpen() || !view || view.webContents.isDestroyed()) {
                    return EMPTY_STATUS
                }
                const wc = view.webContents
                if (activeTarget !== wc) return EMPTY_STATUS
                const currentSession = session
                const seq = ++requestSeq
                highlighted.add(wc)
                const status = yield* Effect.promise(() => runFindStep(wc, lastStatus, forward))
                if (currentSession !== session || !overlays.findBarOpen()) {
                    return EMPTY_STATUS
                }
                const currentView = yield* activeView
                if (currentView?.webContents !== wc) {
                    highlighted.delete(wc)
                    yield* Effect.promise(() => runFindClear(wc))
                    return EMPTY_STATUS
                }
                if (seq === requestSeq) {
                    activeTarget = wc
                    lastStatus = status
                }
                return status
            }),
        close: () =>
            Effect.gen(function* () {
                session += 1
                requestSeq += 1
                overlays.hideFindBar()
                const view = yield* activeView
                yield* clearAll(view?.webContents)
                if (view && !view.webContents.isDestroyed()) {
                    yield* Effect.sync(() => view.webContents.focus())
                }
            }),
        leaveTab: (previous) =>
            Effect.gen(function* () {
                if (!overlays.findBarOpen() && highlighted.size === 0) {
                    if (previous && !previous.isDestroyed()) {
                        yield* Effect.promise(() => waitForPending(previous))
                    }
                    return
                }
                session += 1
                requestSeq += 1
                overlays.hideFindBar()
                yield* clearAll(previous)
            }),
    }
}

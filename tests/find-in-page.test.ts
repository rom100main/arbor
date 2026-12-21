import { Effect } from "effect"
import type { WebContents, WebFrameMain } from "electron"
import { describe, expect, it } from "vite-plus/test"

import {
    makeFind,
    runFindClear,
    runFindSearch,
    runFindStep,
} from "../src/main/windows/find-in-page"
import type { ViewHandle } from "../src/main/windows/host"
import type { Overlays } from "../src/main/windows/overlays"
import type { TabId } from "../src/shared/protocol"

interface FrameOp {
    readonly op: "clear" | "info" | "activate" | "search"
    readonly query?: string
    readonly localActive?: number
}

interface Deferred<T> {
    readonly promise: Promise<T>
    readonly resolve: (value: T) => void
}

const deferred = <T>(): Deferred<T> => {
    let resolve!: (value: T) => void
    const promise = new Promise<T>((r) => {
        resolve = r
    })
    return { promise, resolve }
}

const parseOp = (code: string): FrameOp => {
    const start = code.lastIndexOf("({")
    const raw = code.slice(start + 1, -1)
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion
    return JSON.parse(raw) as FrameOp
}

const fakePage = (options?: {
    total?: number
    onOp?: (op: FrameOp) => Promise<{ total: number; error: string | null }> | undefined
}) => {
    const ops: FrameOp[] = []
    let highlighted = false
    let active = -1
    let focused = 0
    let destroyed = false
    const totalMatches = options?.total ?? 3

    const frame = {
        executeJavaScript: async (code: string) => {
            const op = parseOp(code)
            ops.push(op)
            const custom = options?.onOp?.(op)
            const result = custom ? await custom : undefined
            if (op.op === "clear") {
                highlighted = false
                active = -1
                return result ?? { total: 0, error: null }
            }
            if (op.op === "search") {
                const total = result ? result.total : op.query ? totalMatches : 0
                highlighted = total > 0
                active = -1
                return result ?? { total, error: null }
            }
            if (op.op === "activate") {
                active = op.localActive ?? -1
                return result ?? { total: totalMatches, error: null }
            }
            return result ?? { total: highlighted ? totalMatches : 0, error: null }
        },
    }

    const mainFrame = Object.assign(frame, { framesInSubtree: [frame] })

    const contents = {
        isDestroyed: () => destroyed,
        get mainFrame() {
            // oxlint-disable-next-line typescript/no-unsafe-type-assertion
            return mainFrame as unknown as WebFrameMain
        },
        focus: () => {
            focused += 1
        },
    }

    // oxlint-disable-next-line typescript/no-unsafe-type-assertion
    const webContents = contents as unknown as WebContents
    const handle = (tabId: TabId): ViewHandle => ({
        tabId,
        sessionKey: { kind: "container", containerId: "container-1" },
        webContents,
    })

    return {
        webContents,
        handle,
        ops,
        isHighlighted: () => highlighted || active >= 0,
        activeIndex: () => active,
        focusCount: () => focused,
        destroy: () => {
            destroyed = true
        },
    }
}

const fakeOverlays = () => {
    let open = false
    let showCalls = 0
    let hideCalls = 0
    const overlays = {
        showFindBar: () => {
            open = true
            showCalls += 1
        },
        hideFindBar: () => {
            open = false
            hideCalls += 1
        },
        findBarOpen: () => open,
    }
    return {
        // oxlint-disable-next-line typescript/no-unsafe-type-assertion
        overlays: overlays as unknown as Overlays,
        isOpen: () => open,
        showCalls: () => showCalls,
        hideCalls: () => hideCalls,
    }
}

const query = (text: string) => ({
    query: text,
    caseSensitive: false,
    wholeWord: false,
    regex: false,
})

describe("find-in-page serialization", () => {
    it("aborts an in-flight search before activating and clears after it finishes", async () => {
        const searchStarted = deferred<void>()
        const searchGate = deferred<{ total: number; error: string | null }>()
        const page = fakePage({
            onOp: (op) => {
                if (op.op !== "search") return undefined
                searchStarted.resolve()
                return searchGate.promise
            },
        })

        const searchPromise = runFindSearch(page.webContents, query("hello"))
        await searchStarted.promise
        const clearPromise = runFindClear(page.webContents)

        searchGate.resolve({ total: 4, error: null })
        const [status] = await Promise.all([searchPromise, clearPromise])

        expect(status).toEqual({ total: 0, activeIndex: -1, error: null })
        expect(page.ops.map((o) => o.op)).toEqual(["search", "clear"])
        expect(page.isHighlighted()).toBe(false)
    })

    it("aborts an in-flight step before activating when cleared", async () => {
        const infoStarted = deferred<void>()
        const infoGate = deferred<{ total: number; error: string | null }>()
        const page = fakePage({
            onOp: (op) => {
                if (op.op !== "info") return undefined
                infoStarted.resolve()
                return infoGate.promise
            },
        })

        await runFindSearch(page.webContents, query("hello"))
        page.ops.length = 0

        const stepPromise = runFindStep(
            page.webContents,
            { total: 3, activeIndex: 0, error: null },
            true,
        )
        await infoStarted.promise
        const clearPromise = runFindClear(page.webContents)

        infoGate.resolve({ total: 3, error: null })
        await Promise.all([stepPromise, clearPromise])

        expect(page.ops.map((o) => o.op)).toEqual(["info", "clear"])
        expect(page.isHighlighted()).toBe(false)
    })

    it("skips activating a superseded search when a newer query arrives", async () => {
        const firstStarted = deferred<void>()
        const firstGate = deferred<{ total: number; error: string | null }>()
        const page = fakePage({
            onOp: (op) => {
                if (op.op !== "search" || op.query !== "a") return undefined
                firstStarted.resolve()
                return firstGate.promise
            },
        })

        const first = runFindSearch(page.webContents, query("a"))
        await firstStarted.promise
        const second = runFindSearch(page.webContents, query("ab"))

        firstGate.resolve({ total: 100, error: null })
        const [firstStatus, secondStatus] = await Promise.all([first, second])

        expect(firstStatus).toEqual({ total: 0, activeIndex: -1, error: null })
        expect(secondStatus).toEqual({ total: 3, activeIndex: 0, error: null })
        expect(page.ops.map((o) => (o.query ? `${o.op}:${o.query}` : o.op))).toEqual([
            "search:a",
            "search:ab",
            "activate",
        ])
    })

    it("skips a queued search entirely when cleared before it starts", async () => {
        const page = fakePage()

        const searchPromise = runFindSearch(page.webContents, query("hello"))
        const clearPromise = runFindClear(page.webContents)
        const [status] = await Promise.all([searchPromise, clearPromise])

        expect(status).toEqual({ total: 0, activeIndex: -1, error: null })
        expect(page.ops.map((o) => o.op)).toEqual(["clear"])
        expect(page.isHighlighted()).toBe(false)
    })
})

describe("makeFind", () => {
    it("ignores searches and steps while the find bar is closed", async () => {
        const page = fakePage()
        const active: ViewHandle | undefined = page.handle("tab-1")
        const ui = fakeOverlays()
        const find = makeFind({
            activeView: Effect.sync(() => active),
            overlays: ui.overlays,
        })

        const searchStatus = await Effect.runPromise(find.search(query("hello")))
        const stepStatus = await Effect.runPromise(find.step(true))

        expect(searchStatus).toEqual({ total: 0, activeIndex: -1, error: null })
        expect(stepStatus).toEqual({ total: 0, activeIndex: -1, error: null })
        expect(page.ops).toEqual([])
        expect(page.isHighlighted()).toBe(false)
    })

    it("clears highlights on tab switch even while a search is in flight", async () => {
        const searchStarted = deferred<void>()
        const searchGate = deferred<{ total: number; error: string | null }>()
        const tabA = fakePage({
            onOp: (op) => {
                if (op.op !== "search") return undefined
                searchStarted.resolve()
                return searchGate.promise
            },
        })
        const tabB = fakePage()
        let active: ViewHandle | undefined = tabA.handle("tab-a")
        const ui = fakeOverlays()
        const find = makeFind({
            activeView: Effect.sync(() => active),
            overlays: ui.overlays,
        })

        await Effect.runPromise(find.open())
        const pendingSearch = Effect.runPromise(find.search(query("hello")))
        await searchStarted.promise

        // Switch to tab B while tab A's search is still executing in the renderer.
        active = tabB.handle("tab-b")
        const leaving = Effect.runPromise(find.leaveTab(tabA.webContents))

        searchGate.resolve({ total: 5, error: null })
        await Promise.all([pendingSearch, leaving])

        expect(ui.isOpen()).toBe(false)
        expect(tabA.ops.map((o) => o.op)).toEqual(["search", "clear"])
        expect(tabA.isHighlighted()).toBe(false)
        expect(tabB.isHighlighted()).toBe(false)
    })

    it("clears a new tab if a search raced after activeView switched before leaveTab", async () => {
        const tabA = fakePage()
        const tabB = fakePage()
        let active: ViewHandle | undefined = tabA.handle("tab-a")
        const ui = fakeOverlays()
        const find = makeFind({
            activeView: Effect.sync(() => active),
            overlays: ui.overlays,
        })

        await Effect.runPromise(find.open())
        await Effect.runPromise(find.search(query("hello")))
        expect(tabA.isHighlighted()).toBe(true)

        // Store updates activeTabId to tab B before reconcile runs leaveTab.
        active = tabB.handle("tab-b")
        await Effect.runPromise(find.search(query("hello")))
        expect(tabB.isHighlighted()).toBe(true)

        // Reconcile now leaves tab A: both tab A and tab B must be cleared.
        await Effect.runPromise(find.leaveTab(tabA.webContents))

        expect(ui.isOpen()).toBe(false)
        expect(tabA.isHighlighted()).toBe(false)
        expect(tabB.isHighlighted()).toBe(false)
    })

    it("closes the find bar when the active tab closes before leaveTab", async () => {
        const tabA = fakePage()
        const tabB = fakePage()
        let active: ViewHandle | undefined = tabA.handle("tab-a")
        const ui = fakeOverlays()
        const find = makeFind({
            activeView: Effect.sync(() => active),
            overlays: ui.overlays,
        })

        await Effect.runPromise(find.open())
        await Effect.runPromise(find.search(query("hello")))

        tabA.destroy()
        active = tabB.handle("tab-b")
        await Effect.runPromise(find.leaveTab(undefined))

        expect(ui.isOpen()).toBe(false)
        expect(tabB.ops).toEqual([])
    })

    it("clears highlights and refocuses the active page on close", async () => {
        const tabA = fakePage()
        const active: ViewHandle | undefined = tabA.handle("tab-a")
        const ui = fakeOverlays()
        const find = makeFind({
            activeView: Effect.sync(() => active),
            overlays: ui.overlays,
        })

        await Effect.runPromise(find.open())
        const found = await Effect.runPromise(find.search(query("hello")))
        expect(found).toEqual({ total: 3, activeIndex: 0, error: null })
        expect(tabA.isHighlighted()).toBe(true)

        await Effect.runPromise(find.close())

        expect(ui.isOpen()).toBe(false)
        expect(tabA.isHighlighted()).toBe(false)
        expect(tabA.focusCount()).toBe(1)
    })
})

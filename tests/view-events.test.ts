import { EventEmitter } from "node:events"

import type { WebContents } from "electron"
import { describe, expect, it } from "vite-plus/test"

import type { ViewEvent, ViewHandle } from "../src/main/windows/host"
import {
    attachViewEvents,
    committedUrl,
    ERR_ABORTED,
    isTrackableUrl,
    metaFrom,
} from "../src/main/windows/view-events"

const fakeWebContents = (options?: {
    destroyed?: boolean
    entries?: { url: string; title: string }[]
    activeIndex?: number
}) => {
    const emitter = new EventEmitter()
    const entries = options?.entries ?? []
    const activeIndex = options?.activeIndex ?? entries.length - 1
    const contents = Object.assign(emitter, {
        isDestroyed: () => options?.destroyed ?? false,
        navigationHistory: {
            getActiveIndex: () => activeIndex,
            getEntryAtIndex: (index: number) => entries[index] ?? null,
        },
    })
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion
    return contents as unknown as WebContents
}

const fakeHandle = (webContents: WebContents): ViewHandle => ({
    tabId: "tab-1",
    sessionKey: { kind: "container", containerId: "container-1" },
    webContents,
})

describe("attachViewEvents", () => {
    it("ignores subframe in-page navigations and records main-frame ones", () => {
        const webContents = fakeWebContents()
        const handle = fakeHandle(webContents)
        const events: ViewEvent[] = []
        attachViewEvents(handle, (event) => events.push(event))

        // Embedded iframe doing pushState / replaceState / hashchange must never hijack the tab URL.
        webContents.emit(
            "did-navigate-in-page",
            {},
            "https://accounts.google.com/o/oauth2/iframe#nonce=1",
            false,
        )
        webContents.emit("did-navigate-in-page", {}, "about:blank#widget", false)
        expect(events).toEqual([])

        // Main-frame SPA navigation updates the tab URL and tags the source view.
        webContents.emit("did-navigate-in-page", {}, "https://app.example/dashboard#tab=2", true)
        expect(events).toEqual([
            {
                kind: "navigatedInPage",
                view: handle,
                tabId: "tab-1",
                url: "https://app.example/dashboard#tab=2",
            },
        ])
    })

    it("records committed main-frame navigations and drops untrackable URLs", () => {
        const webContents = fakeWebContents()
        const handle = fakeHandle(webContents)
        const events: ViewEvent[] = []
        attachViewEvents(handle, (event) => events.push(event))

        webContents.emit("did-navigate", {}, "")
        webContents.emit("did-navigate", {}, "chrome-error://chromewebdata/")
        expect(events).toEqual([])

        webContents.emit("did-navigate", {}, "https://final.example/after-redirect")
        expect(events).toEqual([
            {
                kind: "navigated",
                view: handle,
                tabId: "tab-1",
                url: "https://final.example/after-redirect",
            },
        ])
    })

    it("records failed main-frame loads except ERR_ABORTED and ignores subframe failures", () => {
        const webContents = fakeWebContents()
        const handle = fakeHandle(webContents)
        const events: ViewEvent[] = []
        attachViewEvents(handle, (event) => events.push(event))

        // Cancelled navigation (download, 204, replaced load) keeps the previous page.
        webContents.emit(
            "did-fail-load",
            {},
            ERR_ABORTED,
            "ERR_ABORTED",
            "https://dl.example/a.zip",
            true,
        )
        // Subframe error does not change the tab URL.
        webContents.emit(
            "did-fail-load",
            {},
            -105,
            "ERR_NAME_NOT_RESOLVED",
            "https://ad.example/",
            false,
        )
        // Error scheme itself is never stored.
        webContents.emit(
            "did-fail-load",
            {},
            -105,
            "ERR_NAME_NOT_RESOLVED",
            "chrome-error://chromewebdata/",
            true,
        )
        expect(events).toEqual([])

        // Real main-frame load failure (e.g. offline after a redirect) updates the tab URL.
        webContents.emit(
            "did-fail-load",
            {},
            -105,
            "ERR_NAME_NOT_RESOLVED",
            "https://offline.example/page",
            true,
        )
        expect(events).toEqual([
            {
                kind: "loadFailed",
                view: handle,
                tabId: "tab-1",
                url: "https://offline.example/page",
            },
        ])
    })

    it("tags title and favicon events with the source view handle", () => {
        const webContents = fakeWebContents()
        const handle = fakeHandle(webContents)
        const events: ViewEvent[] = []
        attachViewEvents(handle, (event) => events.push(event))

        webContents.emit("page-title-updated", {}, "Example")
        webContents.emit("page-favicon-updated", {}, ["data:,", "https://example.com/icon.png"])
        webContents.emit("page-favicon-updated", {}, ["data:,"])

        expect(events).toEqual([
            { kind: "title", view: handle, tabId: "tab-1", title: "Example" },
            {
                kind: "favicon",
                view: handle,
                tabId: "tab-1",
                favicon: "https://example.com/icon.png",
            },
            { kind: "favicon", view: handle, tabId: "tab-1", favicon: null },
        ])
    })
})

describe("committedUrl", () => {
    it("reads the active committed entry from navigationHistory", () => {
        const webContents = fakeWebContents({
            entries: [
                { url: "https://first.example/", title: "First" },
                { url: "https://redirected.example/final", title: "Final" },
            ],
            activeIndex: 1,
        })
        expect(committedUrl(webContents)).toBe("https://redirected.example/final")
    })

    it("returns null when destroyed, uncommitted, or on chrome-error", () => {
        expect(committedUrl(fakeWebContents({ destroyed: true }))).toBeNull()
        expect(committedUrl(fakeWebContents({ entries: [], activeIndex: -1 }))).toBeNull()
        expect(
            committedUrl(
                fakeWebContents({
                    entries: [{ url: "chrome-error://chromewebdata/", title: "" }],
                    activeIndex: 0,
                }),
            ),
        ).toBeNull()
        expect(isTrackableUrl("")).toBe(false)
        expect(isTrackableUrl("chrome-error://chromewebdata/")).toBe(false)
        expect(isTrackableUrl("https://example.com/")).toBe(true)
    })
})

describe("metaFrom", () => {
    it("preserves title on in-page navigation and failed load, and resets it on full navigation", () => {
        const handle = fakeHandle(fakeWebContents())
        expect(
            metaFrom({
                kind: "navigated",
                view: handle,
                tabId: "tab-1",
                url: "https://example.com/",
            }),
        ).toEqual({ url: "https://example.com/", title: "", favicon: undefined })

        expect(
            metaFrom({
                kind: "navigatedInPage",
                view: handle,
                tabId: "tab-1",
                url: "https://example.com/#section",
            }),
        ).toEqual({ url: "https://example.com/#section" })

        expect(
            metaFrom({
                kind: "loadFailed",
                view: handle,
                tabId: "tab-1",
                url: "https://offline.example/",
            }),
        ).toEqual({ url: "https://offline.example/" })
    })
})

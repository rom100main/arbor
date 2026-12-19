/**
 * Translating Electron `WebContents` navigation and metadata events into Arbor's `ViewEvent`s,
 * and reading the committed main-frame URL off a live view.
 */

import type { WebContents } from "electron"

import type { TabMeta } from "../state/tabs"
import type { ViewEvent, ViewHandle } from "./host"
import { internalFavicon } from "./internal-page-urls"

/** Chromium's net error for a load cancelled or replaced by another navigation: not a failure. */
export const ERR_ABORTED = -3

/** A URL worth recording as a tab's address (never empty or Chromium's internal error scheme). */
export const isTrackableUrl = (url: string): boolean =>
    url.length > 0 && !url.startsWith("chrome-error://")

/**
 * The last committed main-frame URL of a live `WebContents`, or `null` when nothing has committed yet.
 * Reads `navigationHistory` rather than `getURL()`
 * so an in-flight download or uncommited navigation never replaces the page actually on screen.
 */
export const committedUrl = (webContents: WebContents): string | null => {
    if (webContents.isDestroyed()) return null
    const history = webContents.navigationHistory
    const index = history.getActiveIndex()
    if (index < 0) return null
    const url = history.getEntryAtIndex(index)?.url
    return typeof url === "string" && isTrackableUrl(url) ? url : null
}

/** What a page event changes in its tab. */
export const metaFrom = (
    event: Exclude<ViewEvent, { kind: "openChild" | "zoomRequest" }>,
): TabMeta => {
    switch (event.kind) {
        case "title":
            return { title: event.title }
        case "navigated":
            // Internal pages carry their own favicon:
            // Chromium's `page-favicon-updated` is not guaranteed to fire on reload,
            // so assign it here, not from that event.
            return { url: event.url, title: "", favicon: internalFavicon(event.url) ?? undefined }
        case "navigatedInPage":
        case "loadFailed":
            return { url: event.url }
        default:
            return { favicon: event.favicon }
    }
}

/** Subscribe to a view's main-frame navigation and page-metadata events. */
export const attachViewEvents = (handle: ViewHandle, emit: (event: ViewEvent) => void): void => {
    const { tabId, webContents } = handle

    webContents.on("page-title-updated", (_event, title) =>
        emit({ kind: "title", view: handle, tabId, title }),
    )
    webContents.on("did-navigate", (_event, url) => {
        if (!isTrackableUrl(url)) return
        emit({ kind: "navigated", view: handle, tabId, url })
    })
    webContents.on("did-navigate-in-page", (_event, url, isMainFrame) => {
        // Electron emits `did-navigate-in-page` for every frame (including iframes):
        // only the main frame owns the tab's URL.
        if (!isMainFrame || !isTrackableUrl(url)) return
        emit({ kind: "navigatedInPage", view: handle, tabId, url })
    })
    webContents.on(
        "did-fail-load",
        (_event, errorCode, _errorDescription, validatedURL, isMainFrame) => {
            // A failed main-frame load commits an error page without emitting `did-navigate`,
            // record the failed (possibly redirected) URL unless the load was simply aborted.
            if (!isMainFrame || errorCode === ERR_ABORTED || !isTrackableUrl(validatedURL)) return
            emit({ kind: "loadFailed", view: handle, tabId, url: validatedURL })
        },
    )
    webContents.on("page-favicon-updated", (_event, icons) => {
        // "data:," is Chromium's marker for "this page has no favicon".
        const favicon = icons.filter((icon) => icon !== "data:,").at(-1) ?? null
        emit({ kind: "favicon", view: handle, tabId, favicon })
    })
}

/** The types the WindowManager and the Electron window code (`electron-host.ts`) share. */

import { Schema, type Effect, type Scope, type Stream } from "effect"
import type { BrowserWindow, WebContents } from "electron"

import type { ContainerId, NavigationState, TabId } from "../../shared/protocol"
import { isInternalUrl } from "./internal-page-urls"
import type { Overlays } from "./overlays"

/** Which session a tab loads in: Arbor's own for `arbor://`, its Container's otherwise. */
export type SessionKey =
    | { readonly kind: "container"; readonly containerId: ContainerId }
    | { readonly kind: "internal" }

export const sessionKeyFor = (tab: {
    readonly containerId: ContainerId
    readonly url: string
}): SessionKey =>
    isInternalUrl(tab.url)
        ? { kind: "internal" }
        : { kind: "container", containerId: tab.containerId }

export const sameSessionKey = (a: SessionKey, b: SessionKey): boolean =>
    a.kind === "internal"
        ? b.kind === "internal"
        : b.kind === "container" && a.containerId === b.containerId

/** A failed page load. `errno` is Chromium's net error (e.g. -105 ERR_NAME_NOT_RESOLVED), 0 when unknown. */
export class LoadFailed extends Schema.TaggedError<LoadFailed>()("LoadFailed", {
    url: Schema.String,
    errno: Schema.Number,
}) {}

/** A tab's page view. Its session never changes: another key needs another view. */
export interface ViewHandle {
    readonly tabId: TabId
    readonly sessionKey: SessionKey
    readonly webContents: WebContents
}

/** What a page tells Arbor about itself. Every event carries its source view so late events from closed views are ignored. */
export type ViewEvent =
    | {
          readonly kind: "title"
          readonly view: ViewHandle
          readonly tabId: TabId
          readonly title: string
      }
    | {
          readonly kind: "navigated"
          readonly view: ViewHandle
          readonly tabId: TabId
          readonly url: string
      }
    | {
          readonly kind: "navigatedInPage"
          readonly view: ViewHandle
          readonly tabId: TabId
          readonly url: string
      }
    | {
          readonly kind: "loadFailed"
          readonly view: ViewHandle
          readonly tabId: TabId
          readonly url: string
      }
    | {
          readonly kind: "favicon"
          readonly view: ViewHandle
          readonly tabId: TabId
          readonly favicon: string | null
      }
    | {
          readonly kind: "openChild"
          readonly view: ViewHandle
          readonly tabId: TabId
          readonly url: string
          readonly background: boolean
      }
    | {
          /** A zoom key on the page (the menu's fallback for "="): Arbor applies the step itself. */
          readonly kind: "zoomRequest"
          readonly view: ViewHandle
          readonly tabId: TabId
          readonly direction: 1 | -1
      }

export type LoadOutcome = "loaded" | "aborted"

export type HistoryStep = "back" | "forward" | "reload"

/** Back/forward availability read off a tab's live page. */
export const navAvailability = (view: ViewHandle | undefined): NavigationState => {
    if (!view || view.webContents.isDestroyed()) return { canGoBack: false, canGoForward: false }
    const history = view.webContents.navigationHistory
    return { canGoBack: history.canGoBack(), canGoForward: history.canGoForward() }
}

export interface WindowHandle {
    readonly native: BrowserWindow
    /** The popups and the rename modal over this window. They close with it. */
    readonly overlays: Overlays
    /** Completes when the user closes the window. */
    readonly closed: Effect.Effect<void>
    readonly loadShell: Effect.Effect<void>
    readonly focus: Effect.Effect<void>
    readonly createView: (tabId: TabId, sessionKey: SessionKey) => Effect.Effect<ViewHandle>
    /** Put tab view above the other, below the shell. */
    readonly show: (view: ViewHandle) => Effect.Effect<void>
    readonly close: (view: ViewHandle) => Effect.Effect<void>
    /** Resolves when the page has loaded, or `"aborted"` when cancelled (replaced navigation, download, 204). */
    readonly load: (view: ViewHandle, url: string) => Effect.Effect<LoadOutcome, LoadFailed>
    readonly history: (view: ViewHandle, step: HistoryStep) => Effect.Effect<void>
    /** Every view's events, for the life of the window. */
    readonly viewEvents: Stream.Stream<ViewEvent>
    /** A revealed bar floats over the page, so the shell rises above it while one is out. */
    readonly raiseShell: (raised: boolean) => Effect.Effect<void>
    /** Show the native window buttons (traffic lights / window controls) while the title bar is out. */
    readonly setWindowButtons: (shown: boolean) => Effect.Effect<void>
    /** Give the shell keyboard focus (before focusing the address bar). */
    readonly focusShell: Effect.Effect<void>
}

/** What the application menu shows. Compared by value, so an unchanged menu is not rebuilt. */
export interface MenuModel {
    readonly containerNames: ReadonlyArray<string>
    readonly canCloseTab: boolean
    readonly canReopenTab: boolean
    readonly canGoBack: boolean
    readonly canGoForward: boolean
}

export type MenuAction =
    | { readonly kind: "newTab" }
    | { readonly kind: "newContainer" }
    | { readonly kind: "focusAddressBar" }
    | { readonly kind: "focusTabTree" }
    | { readonly kind: "closeTab" }
    | { readonly kind: "reopenTab" }
    | { readonly kind: "stepTab"; readonly delta: 1 | -1 }
    | { readonly kind: "moveTab"; readonly direction: "up" | "down" | "left" | "right" }
    | { readonly kind: "favoriteTab" }
    | { readonly kind: "switchContainer"; readonly index: number }
    | { readonly kind: "history"; readonly step: HistoryStep }
    | { readonly kind: "findInPage" }
    | { readonly kind: "zoom"; readonly direction: 1 | -1 | 0 }
    | { readonly kind: "openSettings" }
    | { readonly kind: "openHistory" }
    | { readonly kind: "toggleDownloads" }
    | { readonly kind: "toggleExtensions" }
    | { readonly kind: "toggleFavorites" }
    | { readonly kind: "toggleSidebar" }
    | { readonly kind: "toggleUrlBar" }
    | { readonly kind: "hibernateTab" }
    | { readonly kind: "navigationList"; readonly direction: "back" | "forward" }

export interface WindowHostService {
    readonly open: Effect.Effect<WindowHandle, never, Scope.Scope>
    /**
     * Arbor was launched again, or the OS asked it to open links:
     * each batch is the URLs to open as tabs (empty for a plain relaunch).
     */
    readonly relaunches: Stream.Stream<ReadonlyArray<string>>
    /** Replace the application menu. `run` is called with the item the user picked. */
    readonly setMenu: (model: MenuModel, run: (action: MenuAction) => void) => Effect.Effect<void>
}

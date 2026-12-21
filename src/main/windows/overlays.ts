/**
 * Small windows over the main window:
 * the omnibox popup, the extensions popup, extension action popups and the rename modal.
 */

import { Predicate } from "effect"
import { BrowserWindow, type BrowserWindowConstructorOptions } from "electron"

import type {
    Anchor,
    FavoriteId,
    FavoritesMode,
    NavigationPopup,
    RenameTarget,
} from "../../shared/protocol"
import type { Pusher } from "../ipc/router"
import { loadRenderer, preloadPath } from "./paths"
import { dismissPopup, showPopup } from "./popup-motion"

const OVERLAY_DEFAULTS = {
    show: false,
    frame: false,
    transparent: true,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    hasShadow: false,
} satisfies BrowserWindowConstructorOptions

/** A frameless child window of `parent`. */
const overlayWindow = (
    parent: BrowserWindow,
    options: BrowserWindowConstructorOptions,
): BrowserWindow => new BrowserWindow({ ...OVERLAY_DEFAULTS, ...options, parent })

/** The click that closes a popup by blurring it also hits its toggle: ignore a reopen just after. */
const dismissGuard = (windowMs: number) => {
    let last: { readonly key: string; readonly at: number } | null = null
    return {
        mark: (key: string): void => {
            last = { key, at: Date.now() }
        },
        suppressed: (key: string): boolean =>
            last !== null && last.key === key && Date.now() - last.at < windowMs,
    }
}

const DISMISS_WINDOW_MS = 400
const POPUP_GAP = 6

const OMNIBOX_MAX_HEIGHT = 400
const NAVIGATION_POPUP_WIDTH = 520
const NAVIGATION_POPUP_MAX_HEIGHT = 420

const EXTENSIONS_POPUP_WIDTH = 320
const EXTENSIONS_POPUP_DEFAULT_HEIGHT = 72
const EXTENSIONS_POPUP_MAX_HEIGHT = 480

const DOWNLOADS_POPUP_WIDTH = 380
const DOWNLOADS_POPUP_DEFAULT_HEIGHT = 220
const DOWNLOADS_POPUP_MAX_HEIGHT = 520

const FAVORITES_POPUP_WIDTH = 360
const FAVORITES_POPUP_DEFAULT_HEIGHT = 560
const FAVORITES_POPUP_MAX_HEIGHT = 720

const FIND_BAR_WIDTH = 440
const FIND_BAR_HEIGHT = 54

const ZOOM_POPUP_WIDTH = 240
const ZOOM_POPUP_HEIGHT = 54

const ACTION_POPUP_MIN_WIDTH = 25
const ACTION_POPUP_MIN_HEIGHT = 25
const ACTION_POPUP_MAX_WIDTH = 800
const ACTION_POPUP_MAX_HEIGHT = 600
const ACTION_POPUP_GAP = 5

/** Shape of electron-chrome-extensions' PopupView used for re-anchoring. */
export interface ExtensionPopupView {
    parent?: Electron.BaseWindow
    browserWindow?: Electron.BrowserWindow
    extensionId?: string
}

export const isExtensionPopupView = (value: unknown): value is ExtensionPopupView =>
    Predicate.hasProperty(value, "browserWindow") && Predicate.hasProperty(value, "parent")

const alive = (win: BrowserWindow | null): win is BrowserWindow =>
    win !== null && !win.isDestroyed()

const closeOnEscape = (win: BrowserWindow, close: () => void): void => {
    win.webContents.on("before-input-event", (event, input) => {
        if (input.type !== "keyDown" || input.key !== "Escape") return
        event.preventDefault()
        close()
    })
}

/** Clamp `value` between `min` and `max`. */
const clamp = (value: number, min: number, max: number): number =>
    Math.min(max, Math.max(min, value))

/** A popup size: within the [min, max] bounds, `min` when the report is nonsense. */
const clampPopupSize = (value: number, min: number, max: number): number =>
    Number.isFinite(value) ? clamp(Math.round(value), min, max) : min

export interface Overlays {
    readonly showOmnibox: (anchor: Anchor, query: string) => void
    readonly hideOmnibox: () => void
    readonly setOmniboxHeight: (height: number) => void
    /** Whether the omnibox popup is showing, so it can take Enter itself. */
    readonly omniboxOpen: () => boolean
    readonly showNavigationPopup: (anchor: Anchor, context: NavigationPopup) => void
    readonly closeNavigationPopup: () => void

    readonly toggleExtensions: (anchor: Anchor) => void
    readonly closeExtensions: () => void
    readonly setExtensionsHeight: (height: number) => void

    readonly toggleDownloads: (anchor: Anchor) => void
    readonly showDownloads: (anchor: Anchor) => void
    readonly closeDownloads: () => void
    readonly setDownloadsHeight: (height: number) => void

    readonly toggleFavorites: (
        anchor: Anchor,
        mode: FavoritesMode,
        favoriteId: FavoriteId | null,
    ) => void
    readonly closeFavorites: () => void
    readonly setFavoritesHeight: (height: number) => void

    /** Open (or, clicked again, close) a pinned extension's action popup above its toolbar button. */
    readonly toggleActionPopup: (options: {
        readonly extensionId: string
        readonly popupUrl: string
        readonly anchor: Anchor | null
        readonly session: Electron.Session
        readonly onWindowOpen: (url: string) => void
    }) => void
    /**
     * Re-anchor an action popup the extension library opened,
     * and bound it to the readable 360..800 by 480..600 range:
     * it grows to its content.
     * `window.open` from the popup goes to `onWindowOpen`
     * (some extensions fall back to it when `browser.tabs` is missing).
     */
    readonly positionLibraryPopup: (
        view: ExtensionPopupView,
        onWindowOpen: (url: string) => void,
    ) => void

    readonly openRename: (target: RenameTarget) => void
    readonly closeRename: () => void

    /** Show the find-in-page bar in the top-right corner of the page. */
    readonly showFindBar: () => void
    readonly hideFindBar: () => void
    readonly findBarOpen: () => boolean

    /** Show the zoom popup in the top-right corner, with the active tab's zoom percent. */
    readonly showZoomPopup: (percent: number) => void
    readonly hideZoomPopup: () => void

    /** Destroy every overlay: the window is closing. */
    readonly closeAll: () => void
}

export const createOverlays = (win: BrowserWindow, ipc: Pusher): Overlays => {
    const dismissed = dismissGuard(DISMISS_WINDOW_MS)

    // Toolbar popups (extensions list, downloads, action popups) hang over the page.
    // The shell keeps the toolbar revealed while one is open,
    // then closes it once the pointer leaves the bar's edge again.
    const libraryPopups = new Set<BrowserWindow>()
    let toolbarPopupShown = false
    const syncToolbarPopup = (): void => {
        const next =
            alive(extensions) ||
            alive(downloads) ||
            alive(favorites) ||
            alive(navigationPopup) ||
            actionPopup !== null ||
            libraryPopups.size > 0
        if (next === toolbarPopupShown) return
        toolbarPopupShown = next
        ipc.push("toolbarPopup", next)
    }

    // --- omnibox popup

    let omnibox: BrowserWindow | null = null
    let omniboxAnchor: Anchor | null = null
    let omniboxHeight = 12
    let lastQuery = ""

    /** Transparent padding around the card inside the popup window (OmniboxPopup.css). */
    const OMNIBOX_POPUP_PADDING = 6

    const placeOmnibox = (): void => {
        if (!alive(omnibox) || !omniboxAnchor) return
        const bounds = win.getContentBounds()
        omnibox.setBounds({
            // The card is inset by the popup padding:
            // grow the window by the same amount so the card lines up with the URL bar / search bar edges.
            x: Math.round(bounds.x + omniboxAnchor.x - OMNIBOX_POPUP_PADDING),
            y: Math.round(
                bounds.y +
                    (omniboxAnchor.below
                        ? omniboxAnchor.y + (omniboxAnchor.height ?? 0) + POPUP_GAP
                        : omniboxAnchor.y - omniboxHeight - POPUP_GAP),
            ),
            width: Math.round(omniboxAnchor.width + OMNIBOX_POPUP_PADDING * 2),
            height: Math.round(omniboxHeight),
        })
    }

    const showOmnibox = (anchor: Anchor, query: string): void => {
        omniboxAnchor = anchor
        lastQuery = query
        if (!alive(omnibox)) {
            const created = overlayWindow(win, {
                focusable: false,
                webPreferences: { preload: preloadPath },
            })
            omnibox = created
            created.on("closed", () => {
                if (omnibox === created) omnibox = null
            })
            ipc.attach(created.webContents)
            // Queries sent while the popup renderer is still loading would be lost.
            created.webContents.on("did-finish-load", () => ipc.push("omniboxQuery", lastQuery))
            void loadRenderer(created, "omnibox")
        }
        placeOmnibox()
        ipc.push("omniboxQuery", lastQuery)
        if (omnibox) showPopup(omnibox, true)
    }

    const hideOmnibox = (): void => {
        if (alive(omnibox) && omnibox.isVisible()) dismissPopup(omnibox, false)
    }

    // --- back/forward navigation history

    let navigationPopup: BrowserWindow | null = null
    const closeNavigationPopup = (): void => {
        if (alive(navigationPopup)) dismissPopup(navigationPopup)
        navigationPopup = null
        syncToolbarPopup()
    }

    const showNavigationPopup = (anchor: Anchor, context: NavigationPopup): void => {
        closeNavigationPopup()
        if (context.entries.length === 0) return
        const bounds = win.getContentBounds()
        const width = Math.min(NAVIGATION_POPUP_WIDTH, bounds.width - 12)
        const height = Math.min(
            NAVIGATION_POPUP_MAX_HEIGHT,
            context.entries.length * 30 + 22,
            anchor.y - POPUP_GAP,
        )
        if (width <= 0 || height <= 12) return
        const created = overlayWindow(win, {
            x: Math.round(bounds.x + clamp(anchor.x, 6, bounds.width - width - 6)),
            y: Math.round(bounds.y + anchor.y - height - POPUP_GAP),
            width: Math.round(width),
            height: Math.round(height),
            webPreferences: { preload: preloadPath },
        })
        navigationPopup = created
        closeOnEscape(created, () => {
            if (navigationPopup === created) closeNavigationPopup()
        })
        created.on("closed", () => {
            if (navigationPopup === created) navigationPopup = null
            syncToolbarPopup()
        })
        created.on("blur", () => {
            if (navigationPopup === created) closeNavigationPopup()
        })
        ipc.attach(created.webContents)
        created.webContents.on("did-finish-load", () => ipc.push("navigationPopup", context))
        void loadRenderer(created, "navigation-popup")
        showPopup(created)
        syncToolbarPopup()
    }

    // --- extensions popup

    let extensions: BrowserWindow | null = null
    let extensionsAnchor: Anchor | null = null
    let extensionsHeight = EXTENSIONS_POPUP_DEFAULT_HEIGHT

    const closeExtensions = (markDismissed = false): void => {
        if (alive(extensions)) {
            if (markDismissed) dismissed.mark("extensions")
            dismissPopup(extensions)
        }
        extensions = null
        syncToolbarPopup()
    }

    const placeExtensions = (): void => {
        if (!alive(extensions) || !extensionsAnchor) return
        const bounds = win.getContentBounds()
        const height = Math.min(extensionsHeight, Math.max(1, extensionsAnchor.y - POPUP_GAP - 6))
        extensions.setBounds({
            x: Math.round(
                bounds.x + extensionsAnchor.x + extensionsAnchor.width - EXTENSIONS_POPUP_WIDTH,
            ),
            y: Math.round(bounds.y + extensionsAnchor.y - height - POPUP_GAP),
            width: EXTENSIONS_POPUP_WIDTH,
            height: Math.round(height),
        })
    }

    const toggleExtensions = (anchor: Anchor): void => {
        if (alive(extensions)) {
            closeExtensions()
            return
        }
        // Clicking the puzzle button to close an open popup races with its blur-close.
        if (dismissed.suppressed("extensions")) return
        extensionsAnchor = anchor
        extensionsHeight = EXTENSIONS_POPUP_DEFAULT_HEIGHT
        const created = overlayWindow(win, {
            width: EXTENSIONS_POPUP_WIDTH,
            height: extensionsHeight,
            webPreferences: { preload: preloadPath },
        })
        extensions = created
        closeOnEscape(created, () => {
            if (extensions === created) closeExtensions()
        })
        created.on("closed", () => {
            if (extensions === created) extensions = null
            syncToolbarPopup()
        })
        created.on("blur", () => {
            if (extensions === created) closeExtensions(true)
        })
        ipc.attach(created.webContents)
        void loadRenderer(created, "extensions")
        placeExtensions()
        showPopup(created)
        syncToolbarPopup()
    }

    // --- downloads popup

    let downloads: BrowserWindow | null = null
    let downloadsAnchor: Anchor | null = null
    let downloadsHeight = DOWNLOADS_POPUP_DEFAULT_HEIGHT

    const closeDownloads = (markDismissed = false): void => {
        if (alive(downloads)) {
            if (markDismissed) dismissed.mark("downloads")
            dismissPopup(downloads)
        }
        downloads = null
        syncToolbarPopup()
    }

    const placeDownloads = (): void => {
        if (!alive(downloads) || !downloadsAnchor) return
        const bounds = win.getContentBounds()
        downloads.setBounds({
            x: Math.round(
                bounds.x + downloadsAnchor.x + downloadsAnchor.width - DOWNLOADS_POPUP_WIDTH,
            ),
            y: Math.round(bounds.y + downloadsAnchor.y - downloadsHeight - POPUP_GAP),
            width: DOWNLOADS_POPUP_WIDTH,
            height: Math.round(downloadsHeight),
        })
    }

    const showDownloads = (anchor: Anchor): void => {
        if (alive(downloads)) return
        downloadsAnchor = anchor
        downloadsHeight = DOWNLOADS_POPUP_DEFAULT_HEIGHT
        const created = overlayWindow(win, {
            width: DOWNLOADS_POPUP_WIDTH,
            height: downloadsHeight,
            webPreferences: { preload: preloadPath },
        })
        downloads = created
        closeOnEscape(created, () => {
            if (downloads === created) closeDownloads()
        })
        created.on("closed", () => {
            if (downloads === created) downloads = null
            syncToolbarPopup()
        })
        created.on("blur", () => {
            if (downloads === created) closeDownloads(true)
        })
        ipc.attach(created.webContents)
        void loadRenderer(created, "downloads")
        placeDownloads()
        showPopup(created)
        syncToolbarPopup()
    }

    const toggleDownloads = (anchor: Anchor): void => {
        if (alive(downloads)) {
            closeDownloads()
            return
        }
        // Clicking the button to close an open popup races with its blur-close.
        if (dismissed.suppressed("downloads")) return
        showDownloads(anchor)
    }

    // --- favorites popup (add/edit via star, list via button)

    let favorites: BrowserWindow | null = null
    let favoritesAnchor: Anchor | null = null
    let favoritesHeight = FAVORITES_POPUP_DEFAULT_HEIGHT
    let favoritesMode: FavoritesMode = "list"
    let favoritesFavoriteId: FavoriteId | null = null

    const closeFavorites = (markDismissed = false): void => {
        if (alive(favorites)) {
            if (markDismissed) dismissed.mark("favorites")
            dismissPopup(favorites)
        }
        favorites = null
        syncToolbarPopup()
    }

    const placeFavorites = (): void => {
        if (!alive(favorites) || !favoritesAnchor) return
        const bounds = win.getContentBounds()
        favorites.setBounds({
            x: Math.round(
                bounds.x + favoritesAnchor.x + favoritesAnchor.width - FAVORITES_POPUP_WIDTH,
            ),
            y: Math.round(bounds.y + favoritesAnchor.y - favoritesHeight - POPUP_GAP),
            width: FAVORITES_POPUP_WIDTH,
            height: Math.round(favoritesHeight),
        })
    }

    const toggleFavorites = (
        anchor: Anchor,
        mode: FavoritesMode,
        favoriteId: FavoriteId | null,
    ): void => {
        // Same request while open closes it.
        if (alive(favorites) && favoritesMode === mode && favoritesFavoriteId === favoriteId) {
            closeFavorites()
            return
        }
        if (dismissed.suppressed("favorites")) return
        favoritesAnchor = anchor
        favoritesMode = mode
        favoritesFavoriteId = favoriteId
        if (alive(favorites)) {
            // Switching between add and list: re-anchor and tell the renderer.
            placeFavorites()
            ipc.push("favoritesContext", { mode, favoriteId })
            favorites.show()
            return
        }
        favoritesHeight = FAVORITES_POPUP_DEFAULT_HEIGHT
        const created = overlayWindow(win, {
            width: FAVORITES_POPUP_WIDTH,
            height: favoritesHeight,
            webPreferences: { preload: preloadPath },
        })
        favorites = created
        closeOnEscape(created, () => {
            if (favorites === created) closeFavorites()
        })
        created.on("closed", () => {
            if (favorites === created) favorites = null
            syncToolbarPopup()
        })
        created.on("blur", () => {
            if (favorites === created) closeFavorites(true)
        })
        ipc.attach(created.webContents)
        created.webContents.on("did-finish-load", () =>
            ipc.push("favoritesContext", { mode, favoriteId }),
        )
        void loadRenderer(created, "favorites")
        placeFavorites()
        showPopup(created)
        syncToolbarPopup()
    }

    // --- extension action popups

    const actionAnchors = new Map<string, Anchor>()

    const anchorAbove = (
        rect: Electron.Rectangle,
        parent: Electron.BaseWindow | undefined,
        extensionId: string | undefined,
    ): Electron.Rectangle => {
        const width = clampPopupSize(rect.width, ACTION_POPUP_MIN_WIDTH, ACTION_POPUP_MAX_WIDTH)
        const height = clampPopupSize(rect.height, ACTION_POPUP_MIN_HEIGHT, ACTION_POPUP_MAX_HEIGHT)
        // The pinned button when there is one, else the puzzle button that lists extensions.
        const target =
            (extensionId ? actionAnchors.get(extensionId) : undefined) ?? extensionsAnchor
        if (!target || !parent || parent.isDestroyed())
            return { x: rect.x, y: rect.y, width, height }
        const content = parent.getContentBounds()
        const cappedWidth = Math.min(width, content.width)
        const cappedHeight = Math.min(height, content.height)
        return {
            x: clamp(
                Math.round(content.x + target.x + target.width - cappedWidth),
                content.x,
                Math.max(content.x, content.x + content.width - cappedWidth),
            ),
            y: clamp(
                Math.round(content.y + target.y - cappedHeight - ACTION_POPUP_GAP),
                content.y,
                Math.max(content.y, content.y + content.height - cappedHeight),
            ),
            width: cappedWidth,
            height: cappedHeight,
        }
    }

    const positionLibraryPopup = (
        view: ExtensionPopupView,
        onWindowOpen: (url: string) => void,
    ): void => {
        const popupWin = view.browserWindow
        if (!popupWin || popupWin.isDestroyed()) return
        // MV3 workers idle-exit,
        // wake this extension's worker so the popup's first runtime messages
        // (e.g. tabs.query side effects) find a listener.
        if (view.extensionId) {
            const ses = popupWin.webContents.session
            const scope = `chrome-extension://${view.extensionId}/`
            void (async () => {
                try {
                    await ses.serviceWorkers.startWorkerForScope(scope)
                } catch {
                    // Best effort: the popup still loads.
                }
            })()
        }
        const setBounds = popupWin.setBounds.bind(popupWin)
        popupWin.setBounds = (rect: Electron.Rectangle): void => {
            setBounds(anchorAbove(rect, view.parent, view.extensionId))
        }
        popupWin.webContents.setWindowOpenHandler(({ url }) => {
            if (url && url !== "about:blank") onWindowOpen(url)
            return { action: "deny" }
        })
        if (!libraryPopups.has(popupWin)) {
            libraryPopups.add(popupWin)
            closeOnEscape(popupWin, () => {
                if (actionPopup?.win === popupWin) closeActionPopup()
                else if (!popupWin.isDestroyed()) popupWin.close()
            })
            popupWin.on("closed", () => {
                libraryPopups.delete(popupWin)
                syncToolbarPopup()
            })
            syncToolbarPopup()
        }
    }

    /**
     * A pinned button's popup, opened by Arbor rather than by electron-chrome-extensions:
     * the library only opens popups from its own surfaces, and pinned buttons are Arbor's UI.
     */
    let actionPopup: { readonly win: BrowserWindow; readonly extensionId: string } | null = null

    const closeActionPopup = (markDismissed = false): void => {
        const open = actionPopup
        actionPopup = null
        if (!open || open.win.isDestroyed()) {
            syncToolbarPopup()
            return
        }
        // Records the close, so the click that caused it is not mistaken for a reopen.
        if (markDismissed) dismissed.mark(`action:${open.extensionId}`)
        dismissPopup(open.win)
        syncToolbarPopup()
    }

    const toggleActionPopup: Overlays["toggleActionPopup"] = (options) => {
        const { extensionId } = options
        if (options.anchor) actionAnchors.set(extensionId, options.anchor)
        // Clicking the same button again closes the popup.
        if (actionPopup?.extensionId === extensionId) {
            closeActionPopup()
            return
        }
        // Clicking the button to close an open popup races with the popup's blur-close.
        if (dismissed.suppressed(`action:${extensionId}`)) return
        closeActionPopup()

        const bounds = win.getContentBounds()
        const created = new BrowserWindow({
            ...OVERLAY_DEFAULTS,
            transparent: false,
            hasShadow: true,
            x: bounds.x,
            y: bounds.y,
            width: ACTION_POPUP_MIN_WIDTH,
            height: ACTION_POPUP_MIN_HEIGHT,
            parent: win,
            webPreferences: {
                session: options.session,
                enablePreferredSizeMode: true,
            },
        })
        actionPopup = { win: created, extensionId }
        created.on("closed", () => {
            if (actionPopup?.win === created) actionPopup = null
            syncToolbarPopup()
        })
        positionLibraryPopup(
            { browserWindow: created, parent: win, extensionId },
            options.onWindowOpen,
        )
        created.webContents.on("preferred-size-changed", (_event, preferredSize) => {
            if (created.isDestroyed()) return
            const current = created.getBounds()
            created.setBounds({
                ...current,
                width: Math.max(current.width, preferredSize.width),
                height: Math.max(current.height, preferredSize.height),
            })
        })
        created.setBounds(created.getBounds())
        void created.loadURL(options.popupUrl)
        showPopup(created)
        created.on("blur", () => {
            if (actionPopup?.win === created) closeActionPopup(true)
        })
        syncToolbarPopup()
    }

    // --- rename modal

    let rename: BrowserWindow | null = null
    let renameTarget: RenameTarget | null = null

    const closeRename = (): void => {
        if (alive(rename)) dismissPopup(rename)
        rename = null
        renameTarget = null
    }

    const openRename = (target: RenameTarget): void => {
        closeRename()
        renameTarget = target
        const bounds = win.getContentBounds()
        const created = overlayWindow(win, { ...bounds, webPreferences: { preload: preloadPath } })
        rename = created
        closeOnEscape(created, () => {
            if (rename === created) closeRename()
        })
        created.on("closed", () => {
            if (rename !== created) return
            rename = null
            renameTarget = null
        })
        ipc.attach(created.webContents)
        // Sent once the page has loaded.
        created.webContents.on("did-finish-load", () => {
            if (renameTarget) ipc.push("renameTarget", renameTarget)
        })
        void loadRenderer(created, "rename")
        showPopup(created)
    }

    // --- find-in-page bar

    // Hidden, not destroyed, on close: the renderer keeps its query for the next open.
    let findBar: BrowserWindow | null = null
    // Logical open state: `findBar.isVisible()` stays true while the hide fade runs.
    let findBarShown = false

    const placeFindBar = (): void => {
        if (!alive(findBar)) return
        const bounds = win.getContentBounds()
        findBar.setBounds({
            x: Math.round(bounds.x + bounds.width - FIND_BAR_WIDTH - 12),
            y: Math.round(bounds.y + 12),
            width: FIND_BAR_WIDTH,
            height: FIND_BAR_HEIGHT,
        })
    }

    const showFindBar = (): void => {
        let createdNow = false
        if (!alive(findBar)) {
            createdNow = true
            const created = overlayWindow(win, {
                width: FIND_BAR_WIDTH,
                height: FIND_BAR_HEIGHT,
                webPreferences: { preload: preloadPath },
            })
            findBar = created
            created.on("closed", () => {
                if (findBar === created) {
                    findBar = null
                    findBarShown = false
                }
            })
            ipc.attach(created.webContents)
            // Focused once the renderer is ready to listen, unless it was already closed.
            created.webContents.on("did-finish-load", () => {
                if (findBar === created && findBarShown) ipc.push("openFind")
            })
            void loadRenderer(created, "find")
        }
        findBarShown = true
        placeFindBar()
        placeZoomPopup()
        if (findBar) showPopup(findBar)
        findBar?.focus()
        // The renderer reloads nothing on reopen: tell it to focus the input.
        if (!createdNow && alive(findBar) && !findBar.webContents.isLoading()) {
            ipc.push("openFind")
        }
    }

    const hideFindBar = (): void => {
        const wasOpen = findBarShown
        findBarShown = false
        if (alive(findBar) && findBar.isVisible()) dismissPopup(findBar, false)
        if (wasOpen) {
            placeZoomPopup()
            ipc.push("closeFind")
        }
    }

    // --- zoom popup
    //
    // Hidden, not destroyed, on close: the renderer keeps its query for the next open.
    let zoomPopup: BrowserWindow | null = null
    let zoomPercent = 100

    const placeZoomPopup = (): void => {
        if (!alive(zoomPopup)) return
        const bounds = win.getContentBounds()
        // The find bar lives in the same corner: stack the zoom popup below it.
        const belowFindBar = findBarShown && alive(findBar)
        zoomPopup.setBounds({
            x: Math.round(bounds.x + bounds.width - ZOOM_POPUP_WIDTH - 12),
            y: Math.round(bounds.y + (belowFindBar ? 12 + FIND_BAR_HEIGHT + 6 : 12)),
            width: ZOOM_POPUP_WIDTH,
            height: ZOOM_POPUP_HEIGHT,
        })
    }

    const showZoomPopup = (percent: number): void => {
        zoomPercent = percent
        if (!alive(zoomPopup)) {
            const created = overlayWindow(win, {
                width: ZOOM_POPUP_WIDTH,
                height: ZOOM_POPUP_HEIGHT,
                webPreferences: { preload: preloadPath },
            })
            zoomPopup = created
            created.on("closed", () => {
                if (zoomPopup === created) zoomPopup = null
            })
            ipc.attach(created.webContents)
            // A push sent while the popup renderer is still loading would be lost.
            created.webContents.on("did-finish-load", () => ipc.push("zoom", zoomPercent))
            void loadRenderer(created, "zoom")
        }
        placeZoomPopup()
        // Never focused: a pinch or shortcut must not steal the page's keyboard focus.
        if (zoomPopup) showPopup(zoomPopup, true)
        ipc.push("zoom", zoomPercent)
    }

    const hideZoomPopup = (): void => {
        if (alive(zoomPopup) && zoomPopup.isVisible()) dismissPopup(zoomPopup, false)
    }

    // --- window wiring

    win.on("resize", () => {
        if (alive(rename)) rename.setBounds(win.getContentBounds())
        placeFindBar()
        placeZoomPopup()
    })
    win.on("move", () => {
        hideOmnibox()
        if (alive(rename)) rename.setBounds(win.getContentBounds())
        placeFindBar()
        placeZoomPopup()
    })
    win.on("blur", hideOmnibox)

    return {
        showOmnibox,
        hideOmnibox,
        setOmniboxHeight: (height) => {
            if (!Number.isFinite(height) || height <= 0) return
            omniboxHeight = clamp(Math.round(height), 0, OMNIBOX_MAX_HEIGHT)
            placeOmnibox()
        },
        omniboxOpen: () => alive(omnibox) && omnibox.isVisible(),
        showNavigationPopup,
        closeNavigationPopup,
        toggleExtensions,
        closeExtensions: () => closeExtensions(),
        setExtensionsHeight: (height) => {
            if (!Number.isFinite(height) || height <= 0) return
            extensionsHeight = clamp(Math.round(height), 0, EXTENSIONS_POPUP_MAX_HEIGHT)
            placeExtensions()
        },
        toggleDownloads,
        showDownloads,
        closeDownloads: () => closeDownloads(),
        setDownloadsHeight: (height) => {
            if (!Number.isFinite(height) || height <= 0) return
            downloadsHeight = clamp(Math.round(height), 0, DOWNLOADS_POPUP_MAX_HEIGHT)
            placeDownloads()
        },
        toggleFavorites,
        closeFavorites: () => closeFavorites(),
        setFavoritesHeight: (height) => {
            if (!Number.isFinite(height) || height <= 0) return
            favoritesHeight = clamp(Math.round(height), 0, FAVORITES_POPUP_MAX_HEIGHT)
            placeFavorites()
        },
        toggleActionPopup,
        positionLibraryPopup,
        openRename,
        closeRename,
        showFindBar,
        hideFindBar,
        findBarOpen: () => findBarShown && alive(findBar),
        showZoomPopup,
        hideZoomPopup,
        closeAll: () => {
            if (alive(omnibox)) omnibox.destroy()
            closeNavigationPopup()
            closeExtensions()
            closeDownloads()
            closeFavorites()
            closeActionPopup()
            closeRename()
            findBarShown = false
            if (alive(findBar)) findBar.destroy()
            findBar = null
            if (alive(zoomPopup)) zoomPopup.destroy()
            zoomPopup = null
            libraryPopups.clear()
            syncToolbarPopup()
        },
    }
}

/**
 * The WindowManager module: opens the main window and keeps it showing the store's state.
 * Behind it: tab views, navigation, overlays, the menu and the window's IPC.
 *
 * One window per run: it opens at startup, and closing it ends `start`, which quits the app.
 */

import { Context, Effect, FiberSet, Layer, Semaphore, Stream } from "effect"

import { UnknownTab } from "../../shared/errors"
import { TAB_EVENTS } from "../../shared/ipc/channels"
import type { TabId, TabNode } from "../../shared/protocol"
import { DEFAULT_SETTINGS, HISTORY_URL, SETTINGS_URL, isNewTabUrl } from "../../shared/settings"
import { Downloads } from "../downloads/downloads"
import { Extensions } from "../extension/extensions"
import { PermissionPrompts } from "../extension/prompts"
import { Favorites } from "../favorites/service"
import { History } from "../history/service"
import { IpcPush, serveEvents, serveRequests } from "../ipc/router"
import { windowEvents, windowRequests, type WindowContext } from "../ipc/window-channels"
import { SettingsStore } from "../settings"
import { closeEmptiesContainer } from "../state/close-reopen"
import { keyboardMove } from "../state/moves"
import { snapshot } from "../state/state"
import { BrowserStore } from "../state/store"
import { stepVisibleTab } from "../state/tab-order"
import { Updater } from "../update/updater"
import { autoHibernate } from "./auto-hibernate"
import { CurrentWindow } from "./current-window"
import { makeWindowHost } from "./electron-host"
import { runFindClear } from "./find-in-page"
import {
    navAvailability,
    sameSessionKey,
    sessionKeyFor,
    type HistoryStep,
    type MenuAction,
    type ViewEvent,
    type ViewHandle,
} from "./host"
import { internalFavicon, isInternalPageUrl } from "./internal-page-urls"
import { menuModel, sameMenuModel } from "./menu"
import { TabMediaController } from "./tab-media"
import { committedUrl, metaFrom } from "./view-events"
import { makeZoom } from "./zoom"

export interface WindowManagerService {
    /** Open the main window and run it. Completes when the user closes it: the app then quits. */
    readonly start: Effect.Effect<void>
}

export class WindowManager extends Context.Service<WindowManager, WindowManagerService>()(
    "arbor.WindowManager",
) {
    static readonly layer = Layer.effect(
        WindowManager,
        Effect.gen(function* () {
            const store = yield* BrowserStore
            const settings = yield* SettingsStore
            const pushes = yield* IpcPush
            const host = yield* makeWindowHost
            const prompts = yield* PermissionPrompts
            const extensions = yield* Extensions
            const currentWindow = yield* CurrentWindow
            const updater = yield* Updater
            const downloads = yield* Downloads
            const history = yield* History
            const favorites = yield* Favorites

            const logged = (label: string) => (effect: Effect.Effect<unknown, unknown>) =>
                effect.pipe(
                    Effect.asVoid,
                    Effect.catchCause((cause) => Effect.logDebug(label, cause)),
                )

            /** A fresh profile gets one Container. */
            const seedIfEmpty = Effect.gen(function* () {
                if ((yield* store.state).containers.length > 0) return
                yield* store.createContainer().pipe(Effect.ignore)
            })

            const runWindow = Effect.gen(function* () {
                const handle = yield* host.open
                const scope = yield* Effect.scope
                const run = yield* FiberSet.makeRuntime()
                const background = (effect: Effect.Effect<unknown, unknown>): void => {
                    run(logged("Window task failed")(effect))
                }

                const { overlays } = handle

                const views = new Map<TabId, ViewHandle>()
                const loadTokens = new WeakMap<ViewHandle, number>()
                const syncCommittedUrl = (tabId: TabId, view: ViewHandle): Effect.Effect<void> => {
                    if (view.webContents.isDestroyed() || view.webContents.isLoadingMainFrame()) {
                        return Effect.void
                    }
                    const liveUrl = committedUrl(view.webContents)
                    return liveUrl === null
                        ? Effect.void
                        : store.updateTabMeta(tabId, { url: liveUrl })
                }
                // Before the window closes its views and persistence flushes state.json,
                // commit any live main-frame URL whose `did-navigate` event is still queued.
                yield* Effect.addFinalizer(() =>
                    Effect.forEach([...views], ([tabId, view]) => syncCommittedUrl(tabId, view), {
                        discard: true,
                    }),
                )
                const scrollPositions = new Map<TabId, number>()
                const setScroll = (tabId: TabId, percent: number): void => {
                    if ((scrollPositions.get(tabId) ?? 0) === percent) return
                    if (percent === 0) scrollPositions.delete(tabId)
                    else scrollPositions.set(tabId, percent)
                    background(pushes.push("tabScroll", { tabId, percent }))
                }
                const media = new TabMediaController((state) =>
                    background(pushes.push("tabMedia", state)),
                )
                let shown: TabId | null = null
                // The tab whose zoom the popup last showed.
                let zoomShown: TabId | null = null
                // Views change from the store's changes and from `ensureTabView`, one at a time.
                const lock = yield* Semaphore.make(1)

                const focusAddressBar = Effect.andThen(
                    handle.focusShell,
                    pushes.push("focusOmnibox"),
                )

                // Zoom always targets the active tab's page, whatever asked for the change.
                const zoom = makeZoom({
                    activeView: Effect.map(store.state, (state) => {
                        const { activeTabId } = snapshot(state)
                        return activeTabId !== null ? views.get(activeTabId) : undefined
                    }),
                    overlays,
                    pushes,
                })

                const loadInBackground = (view: ViewHandle, url: string) => {
                    const token = (loadTokens.get(view) ?? 0) + 1
                    loadTokens.set(view, token)
                    return Effect.forkIn(
                        handle.load(view, url).pipe(
                            Effect.andThen((outcome) => {
                                // A load aborted without a replacement (download, 204, cancelled load)
                                // leaves the previous page on screen: restore the tab's URL to match it.
                                if (
                                    outcome !== "aborted" ||
                                    loadTokens.get(view) !== token ||
                                    views.get(view.tabId) !== view
                                ) {
                                    return Effect.void
                                }
                                return syncCommittedUrl(view.tabId, view)
                            }),
                            Effect.catchTag("LoadFailed", (error) =>
                                Effect.logDebug(
                                    `Load failed url=${error.url} errno=${error.errno}`,
                                ),
                            ),
                        ),
                        scope,
                    )
                }

                const viewFor = (tab: TabNode) =>
                    Effect.gen(function* () {
                        const existing = views.get(tab.id)
                        if (existing) return existing
                        const view = yield* handle.createView(tab.id, sessionKeyFor(tab))
                        views.set(tab.id, view)
                        view.webContents.on("ipc-message", (event, channel, value: unknown) => {
                            if (
                                event.senderFrame !== view.webContents.mainFrame ||
                                views.get(tab.id) !== view
                            )
                                return
                            if (channel === TAB_EVENTS.scroll) {
                                if (
                                    typeof value !== "number" ||
                                    !Number.isInteger(value) ||
                                    value < 0 ||
                                    value > 100
                                )
                                    return
                                setScroll(tab.id, value)
                                return
                            }
                            // A pinch on the page: zoom that tab, but only while it is the active one.
                            if (channel === TAB_EVENTS.zoom && (value === 1 || value === -1)) {
                                background(
                                    Effect.gen(function* () {
                                        if (snapshot(yield* store.state).activeTabId !== tab.id)
                                            return
                                        yield* zoom.apply(value)
                                    }),
                                )
                            }
                        })
                        media.attach(tab.id, view.webContents)
                        yield* loadInBackground(view, tab.url)
                        return view
                    })

                /**
                 * One rule per state, with no diffing:
                 * close the views that no longer fit their tab, show the active tab, push the state.
                 * Reads the latest store state under `lock` so rapid navigations never load a stale URL.
                 */
                const reconcile = Effect.gen(function* () {
                    let state = yield* store.state
                    for (const [tabId, view] of views) {
                        const tab = state.tabs.get(tabId)
                        // A tab moved to another Container,
                        // or into or out of `arbor://`, needs a view on another session.
                        // A hibernated tab has no page at all.
                        if (
                            tab &&
                            !tab.hibernated &&
                            sameSessionKey(view.sessionKey, sessionKeyFor(tab))
                        )
                            continue
                        // Capture the live committed URL before dropping a hibernating or container-moved view
                        // (skipping `arbor://` <-> web switches where `tab.url` already holds the destination).
                        if (tab && view.sessionKey.kind === sessionKeyFor(tab).kind) {
                            yield* syncCommittedUrl(tabId, view)
                            state = yield* store.state
                        }
                        views.delete(tabId)
                        setScroll(tabId, 0)
                        media.remove(tabId)
                        if (shown === tabId) shown = null
                        yield* handle.close(view)
                    }
                    const snap = snapshot(state)
                    const active = snap.activeTabId ? state.tabs.get(snap.activeTabId) : undefined
                    if (active && !active.hibernated && shown !== active.id) {
                        // Leaving a tab clears its find highlights and closes the bar.
                        if (overlays.findBarOpen() && shown !== null) {
                            const previous = views.get(shown)
                            if (previous) {
                                yield* Effect.promise(() => runFindClear(previous.webContents))
                            }
                            overlays.hideFindBar()
                        }
                        yield* handle.show(yield* viewFor(active))
                        shown = active.id
                        if (isNewTabUrl(active.url)) {
                            const current = yield* settings.get
                            if (!current.newTabShowSearchBar) yield* focusAddressBar
                        }
                    }
                    // Loaded background tabs need a view even before they are selected.
                    for (const tab of state.tabs.values()) {
                        if (!tab.hibernated && !views.has(tab.id)) yield* viewFor(tab)
                    }
                    // Read after (possibly) creating the active view,
                    // so the toolbar greys Back/Forward from the page actually shown.
                    const next = snapshot(
                        state,
                        navAvailability(
                            snap.activeTabId !== null ? views.get(snap.activeTabId) : undefined,
                        ),
                    )
                    yield* pushes.push("state", next)
                    // The zoom popup follows the tab on screen: each page keeps its own zoom.
                    const activeShown = active && !active.hibernated ? active.id : null
                    if (zoomShown !== activeShown) {
                        zoomShown = activeShown
                        yield* zoom.sync()
                    }
                }).pipe(Semaphore.withPermit(lock))

                const navigate = (tabId: TabId, url: string) =>
                    Effect.gen(function* () {
                        const tab = (yield* store.state).tabs.get(tabId)
                        if (!tab) return
                        if (tab.hibernated) {
                            yield* store.selectTab(tabId).pipe(Effect.ignore)
                        }
                        const view = views.get(tabId)
                        // Another session means another view, which reconciliation creates and loads.
                        const sameView =
                            view !== undefined &&
                            sameSessionKey(
                                view.sessionKey,
                                sessionKeyFor({ containerId: tab.containerId, url }),
                            )
                        yield* store.updateTabMeta(tabId, { url })
                        if (sameView) yield* loadInBackground(view, url)
                    }).pipe(Semaphore.withPermit(lock))

                /** A link the OS opened with Arbor (default browser) */
                const openExternalUrl = (url: string) =>
                    Effect.gen(function* () {
                        const state = yield* store.state
                        const { activeTabId } = snapshot(state)
                        const active = activeTabId ? state.tabs.get(activeTabId) : undefined
                        if (active && !active.hibernated && isNewTabUrl(active.url)) {
                            yield* navigate(active.id, url)
                            return
                        }
                        yield* store.createTab(url)
                    })

                /** The tab's current URL for late meta events (title / favicon). */
                const recordHistory = (event: ViewEvent): Effect.Effect<void> =>
                    Effect.gen(function* () {
                        const tab = (yield* store.state).tabs.get(event.tabId)
                        if (!tab) return
                        if (event.kind === "navigated") {
                            yield* history.visit({ url: event.url, containerId: tab.containerId })
                            yield* history.meta(event.url, { title: "" })
                        } else if (event.kind === "navigatedInPage") {
                            yield* history.inPage(event.url, tab.containerId)
                        } else if (event.kind === "title") {
                            yield* history.meta(tab.url, { title: event.title })
                        } else if (event.kind === "favicon") {
                            yield* history.meta(tab.url, { favicon: event.favicon })
                            // Bookmarks keep the favicon they were starred with,
                            // which may be missing: refresh them from live tabs.
                            if (event.favicon !== null) {
                                yield* favorites.syncFavicon(tab.url, event.favicon)
                            }
                        }
                        // A navigation that resets the title must also clear the entry's stale title
                        // (already done, via the meta call above, for "navigated").
                    })

                const applyViewEvent = (event: ViewEvent) => {
                    // Drop queued events from views already closed or replaced
                    // (hibernation, container move, `arbor://` <-> web switch).
                    if (views.get(event.tabId) !== event.view) return Effect.void
                    if (event.kind === "openChild") {
                        return logged("Child tab failed")(
                            store.createChildTab(event.tabId, event.url, event.background),
                        )
                    }
                    if (event.kind === "zoomRequest") {
                        return logged("Zoom failed")(
                            Effect.gen(function* () {
                                // A pinch that lands after a tab switch must not zoom the new tab.
                                if (snapshot(yield* store.state).activeTabId !== event.tabId) return
                                yield* zoom.apply(event.direction)
                            }),
                        )
                    }
                    return Effect.gen(function* () {
                        let meta = metaFrom(event)
                        // A `null` favicon (Chromium's "no favicon" marker) must not
                        // clear the icon of an internal page, whose favicon comes
                        // from `internalFavicon` above.
                        if (meta.favicon === null && event.kind === "favicon") {
                            const tab = (yield* store.state).tabs.get(event.tabId)
                            if (tab && isInternalPageUrl(tab.url)) {
                                meta = { ...meta, favicon: internalFavicon(tab.url) }
                            }
                        }
                        yield* store.updateTabMeta(event.tabId, meta)
                        yield* recordHistory(event).pipe(
                            Effect.catchCause((cause) =>
                                Effect.logError("History record failed", cause),
                            ),
                        )
                    })
                }

                // --- menu

                const historyStep = (step: HistoryStep) =>
                    Effect.gen(function* () {
                        const { activeTabId } = snapshot(yield* store.state)
                        const view = activeTabId ? views.get(activeTabId) : undefined
                        if (view) yield* handle.history(view, step)
                    })

                let lastVisibleSidebar: "displayed" | "compact" =
                    DEFAULT_SETTINGS.sidebarVisibility === "displayed" ? "displayed" : "compact"
                const menuAction = (action: MenuAction): Effect.Effect<void> =>
                    Effect.flatMap(store.state, (state) => {
                        const { activeContainerId, activeTabId } = snapshot(state)
                        switch (action.kind) {
                            case "newTab":
                                return Effect.ignore(store.createTab())
                            case "newContainer":
                                return Effect.ignore(store.createContainer())
                            case "focusAddressBar":
                                return focusAddressBar
                            case "focusTabTree":
                                return Effect.andThen(
                                    handle.focusShell,
                                    pushes.push("focusTabTree"),
                                )
                            case "closeTab": {
                                if (activeTabId === null) return Effect.void
                                // Closing a container's last tab asks first, like a shell close.
                                if (closeEmptiesContainer(state, activeTabId)) {
                                    const tab = state.tabs.get(activeTabId)
                                    if (tab) {
                                        const container = state.containers.find(
                                            (c) => c.id === tab.containerId,
                                        )
                                        return pushes.push("confirmCloseContainer", {
                                            tabId: activeTabId,
                                            containerId: tab.containerId,
                                            containerName: container?.name ?? "",
                                        })
                                    }
                                }
                                return Effect.ignore(store.closeTab(activeTabId))
                            }
                            case "reopenTab":
                                return Effect.ignore(store.reopenTab())
                            case "stepTab": {
                                const next =
                                    activeContainerId === null
                                        ? null
                                        : stepVisibleTab(
                                              state.tabs,
                                              activeContainerId,
                                              activeTabId,
                                              action.delta,
                                          )
                                return next === null
                                    ? Effect.void
                                    : Effect.ignore(store.selectTab(next))
                            }
                            case "moveTab": {
                                if (activeTabId === null) return Effect.void
                                const move = keyboardMove(state, activeTabId, action.direction)
                                if (!move) return Effect.void
                                return Effect.gen(function* () {
                                    if (action.direction === "right" && move.parentId !== null) {
                                        yield* store
                                            .setCollapsed(move.parentId, false)
                                            .pipe(Effect.ignore)
                                    }
                                    yield* store.moveTab(move).pipe(Effect.ignore)
                                })
                            }
                            case "favoriteTab":
                                return pushes.push("favoriteTab")
                            case "openSettings":
                            case "openHistory": {
                                const url =
                                    action.kind === "openSettings" ? SETTINGS_URL : HISTORY_URL
                                const existing = [...state.tabs.values()].find((tab) =>
                                    tab.url.startsWith(url),
                                )
                                return existing
                                    ? Effect.ignore(store.selectTab(existing.id))
                                    : Effect.ignore(store.createTab(url))
                            }
                            case "toggleDownloads":
                                return pushes.push("toolbarShortcut", "downloads")
                            case "toggleExtensions":
                                return pushes.push("toolbarShortcut", "extensions")
                            case "toggleFavorites":
                                return pushes.push("toolbarShortcut", "favorites")
                            case "navigationList":
                                return pushes.push(
                                    "toolbarShortcut",
                                    action.direction === "back" ? "backHistory" : "forwardHistory",
                                )
                            case "toggleSidebar":
                                return Effect.gen(function* () {
                                    const current = (yield* settings.get).sidebarVisibility
                                    if (current !== "hidden") lastVisibleSidebar = current
                                    yield* settings
                                        .set({
                                            sidebarVisibility:
                                                current === "hidden"
                                                    ? lastVisibleSidebar
                                                    : "hidden",
                                        })
                                        .pipe(Effect.ignore)
                                })
                            case "toggleUrlBar":
                                return Effect.gen(function* () {
                                    const current = (yield* settings.get).urlBarVisibility
                                    yield* settings
                                        .set({
                                            urlBarVisibility:
                                                current === "hidden" ? "displayed" : "hidden",
                                        })
                                        .pipe(Effect.ignore)
                                })
                            case "hibernateTab":
                                return activeTabId === null
                                    ? Effect.void
                                    : Effect.ignore(store.hibernateTab(activeTabId))
                            case "switchContainer": {
                                const container = state.containers[action.index]
                                return container
                                    ? Effect.ignore(store.switchContainer(container.id))
                                    : Effect.void
                            }
                            case "findInPage":
                                return Effect.sync(() => overlays.showFindBar())
                            case "zoom":
                                return zoom.apply(action.direction)
                            // The last kind left: "history".
                            default:
                                return historyStep(action.step)
                        }
                    })

                /** Rebuilt only when what it shows changes: not on every title or favicon update. */
                const menu = store.changes.pipe(
                    Stream.map((state) => {
                        const model = menuModel(state)
                        const { activeTabId } = snapshot(state)
                        const nav = navAvailability(
                            activeTabId !== null ? views.get(activeTabId) : undefined,
                        )
                        return {
                            ...model,
                            canGoBack: nav.canGoBack,
                            canGoForward: nav.canGoForward,
                        }
                    }),
                    Stream.changesWith(sameMenuModel),
                    Stream.runForEach((model) =>
                        host.setMenu(model, (action) => {
                            background(menuAction(action))
                        }),
                    ),
                )

                /** Every settings change goes to every renderer. */
                const broadcastSettings = settings.changes.pipe(
                    Stream.drop(1), // first emission already loaded
                    Stream.runForEach((next) => pushes.push("settings", next)),
                )

                /** The download list, to every renderer. The first emission is the current list. */
                const broadcastDownloads = downloads.changes.pipe(
                    Stream.runForEach((next) => pushes.push("downloads", next)),
                )

                /** The history list, to every renderer (history page + omnibox). */
                const broadcastHistory = history.changes.pipe(
                    Stream.runForEach((next) => pushes.push("history", next)),
                )

                /** The favorites tree, to every renderer (toolbar + favorites popup). */
                const broadcastFavorites = favorites.changes.pipe(
                    Stream.runForEach((next) => pushes.push("favorites", next)),
                )

                // --- start

                const ctx: WindowContext = {
                    store,
                    settings,
                    pushes,
                    prompts,
                    extensions,
                    updater,
                    downloads,
                    history,
                    favorites,
                    media,
                    scrollPositions,
                    handle,
                    overlays,
                    zoom,
                    viewOf: (tabId) => views.get(tabId),
                    navigate,
                    background,
                }
                yield* Effect.all([
                    serveRequests(windowRequests(ctx)),
                    serveEvents(windowEvents(ctx)),
                ])
                // After the channels: the shell asks for the snapshot and settings as it loads.
                // Before the tab views: a tab restored on `arbor://settings` that loads
                // while the dev server is still serving the shell gets ERR_FAILED on its assets.
                yield* handle.loadShell

                yield* handle.viewEvents.pipe(Stream.runForEach(applyViewEvent), Effect.forkScoped)
                // The first emission is the current state: the window renders it at once.
                yield* store.changes.pipe(
                    Stream.runForEach(() =>
                        reconcile.pipe(
                            Effect.catchCause((cause) =>
                                Effect.logError("Window sync failed", cause),
                            ),
                        ),
                    ),
                    Effect.forkScoped,
                )
                yield* Effect.forkScoped(menu)
                yield* Effect.forkScoped(broadcastSettings)
                yield* Effect.forkScoped(broadcastDownloads)
                yield* Effect.forkScoped(broadcastHistory)
                yield* Effect.forkScoped(broadcastFavorites)
                yield* autoHibernate(media).pipe(
                    Effect.provideService(BrowserStore, store),
                    Effect.provideService(SettingsStore, settings),
                    Effect.forkScoped,
                )
                // A link opened with Arbor, or a plain relaunch: open every link, then come forward.
                yield* host.relaunches.pipe(
                    Stream.runForEach((urls) =>
                        Effect.gen(function* () {
                            for (const url of urls) {
                                yield* openExternalUrl(url).pipe(
                                    Effect.catchCause((cause) =>
                                        Effect.logError("External link failed", cause),
                                    ),
                                )
                            }
                            yield* handle.focus
                        }),
                    ),
                    Effect.forkScoped,
                )

                yield* currentWindow.opened({
                    native: handle.native,
                    overlays,
                    ensureTabView: (tabId) =>
                        Effect.gen(function* () {
                            const tab = (yield* store.state).tabs.get(tabId)
                            if (!tab) return yield* new UnknownTab({ tabId })
                            return yield* viewFor(tab)
                        }).pipe(Semaphore.withPermit(lock)),
                    tabIdFor: (webContents) => {
                        for (const [tabId, view] of views) {
                            if (view.webContents === webContents) return tabId
                        }
                        return null
                    },
                })
                yield* handle.closed
            }).pipe(Effect.scoped)

            return { start: Effect.andThen(seedIfEmpty, runWindow) }
        }),
    )
}

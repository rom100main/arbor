/** The Electron side of the main window: the window, the shell view, the tab views and their sessions. */

import { Deferred, Effect, FiberSet, Option, Queue, Schema, Stream } from "effect"
import {
    BrowserWindow,
    Menu,
    app,
    WebContentsView,
    nativeTheme,
    session,
    type Session,
} from "electron"

import {
    CHROME_COLORS,
    FRAME_INSET,
    FRAME_RADIUS,
    TITLEBAR_HEIGHT,
} from "../../shared/chrome-style"
import { containerPartition } from "../../shared/constants"
import type { ContainerId } from "../../shared/protocol"
import type { Settings } from "../../shared/settings"
import { Adblock } from "../adblock"
import { Downloads } from "../downloads/downloads"
import { Extensions } from "../extension/extensions"
import { IpcPush, makePusher } from "../ipc/router"
import { SettingsStore } from "../settings"
import { chromeUserAgent } from "../user-agent"
import { buildContextMenu } from "./context-menu"
import { initialLaunchUrls, subscribeOpenUrls, urlsFromCommandLine } from "./external-urls"
import {
    LoadFailed,
    type SessionKey,
    type ViewEvent,
    type ViewHandle,
    type WindowHandle,
    type WindowHostService,
} from "./host"
import { internalSession, registerInternalPages } from "./internal-pages"
import { menuTemplate } from "./menu"
import { createOverlays } from "./overlays"
import { appIconPath, loadRenderer, scrollPreloadPath } from "./paths"
import { createShell } from "./shell-view"

/** The window background behind the renderer, so a dark theme does not flash white before first paint. */
const windowBackground = (settings: Settings): string => {
    const dark =
        settings.theme === "system" ? nativeTheme.shouldUseDarkColors : settings.theme === "dark"
    return CHROME_COLORS[dark ? "dark" : "light"]
}

/** Each Container gets their own session, so cookies, storage and extensions stay apart. */
export const sessionForContainer = (containerId: ContainerId): Session =>
    session.fromPartition(containerPartition(containerId))

/**
 * True when a `window.open` call expects a real popup window linked via `window.opener`
 * (OAuth / "Sign in with Google" popups, payment windows, two-step `about:blank` popups).
 * Plain `target="_blank"` and Cmd/Ctrl+Click open as Arbor child tabs instead.
 */
const isPopupWindow = (url: string, disposition: string, features: string): boolean =>
    disposition === "new-window" ||
    features.trim().length > 0 ||
    url === "" ||
    url === "about:blank"

/** Electron rejects `loadURL` with an Error carrying Chromium's `errno`. */
const errnoOf = Schema.decodeUnknownOption(Schema.Struct({ errno: Schema.Number }))

/** Chromium's net error for a load replaced by another navigation: not a failure. */
const ERR_ABORTED = -3

const loadUrl = (view: WebContentsView, url: string): Effect.Effect<void, LoadFailed> =>
    Effect.tryPromise({
        try: () => view.webContents.loadURL(url),
        catch: (error) =>
            new LoadFailed({
                url,
                errno: Option.match(errnoOf(error), { onNone: () => 0, onSome: (e) => e.errno }),
            }),
    }).pipe(
        Effect.catchIf(
            (error) => error.errno === ERR_ABORTED,
            () => Effect.void,
        ),
    )

/** The window, the shell, the tab views and their sessions, the menu: everything the WindowManager drives in Electron. */
export const makeWindowHost: Effect.Effect<
    WindowHostService,
    never,
    SettingsStore | IpcPush | Extensions | Downloads | Adblock
> = Effect.gen(function* () {
    const settingsStore = yield* SettingsStore
    const pushes = yield* IpcPush
    const extensions = yield* Extensions
    const downloads = yield* Downloads
    const adblock = yield* Adblock
    // arbor:// internal pages: their own session, so only they carry the preload bridge.
    registerInternalPages()
    // Reuse the normalized fallback UA set before app.whenReady()
    // so main frames, subframes, Service Workers, Shared Workers, and popups all agree on the exact same UA.
    const browserUserAgent = chromeUserAgent(app.userAgentFallback, app.getName(), app.getVersion())
    app.userAgentFallback = browserUserAgent
    session.defaultSession.setUserAgent(browserUserAgent)
    const configuredSessions = new WeakSet<Session>()

    /** A Container's session gets the browser UA and the extension stack before any page uses it. */
    const sessionFor = (key: SessionKey): Effect.Effect<Session> => {
        if (key.kind === "internal") return Effect.succeed(internalSession())
        const partition = sessionForContainer(key.containerId)
        if (!configuredSessions.has(partition)) {
            configuredSessions.add(partition)
            partition.setUserAgent(browserUserAgent)
        }
        return Effect.as(
            Effect.andThen(
                extensions.install(partition),
                Effect.andThen(downloads.attach(partition), adblock.attach(partition)),
            ),
            partition,
        )
    }

    const open = Effect.gen(function* () {
        const run = yield* FiberSet.makeRuntime()
        let settings = yield* settingsStore.get
        const closed = yield* Deferred.make<void>()
        const events = yield* Queue.unbounded<ViewEvent>()
        const offer = (event: ViewEvent): void => {
            Queue.offerUnsafe(events, event)
        }

        const win = yield* Effect.acquireRelease(
            Effect.sync(() => {
                const created = new BrowserWindow({
                    width: 1440,
                    height: 900,
                    minWidth: 720,
                    minHeight: 480,
                    show: false,
                    title: "Arbor",
                    // No native title bar:
                    // the shell draws its own and reveals it on top-edge hover, like the toolbar at the bottom.
                    // Window buttons stay hidden until the title bar is out.
                    titleBarStyle: "hidden",
                    titleBarOverlay: true,
                    // macOS and Windows take the icon from the app bundle and the .exe.
                    icon: process.platform === "linux" ? appIconPath : undefined,
                    backgroundColor: windowBackground(settings),
                })
                if (process.platform === "darwin") created.setWindowButtonVisibility(false)
                else created.setTitleBarOverlay({ height: 0 })
                created.on("closed", () => Deferred.doneUnsafe(closed, Effect.void))
                return created
            }),
            (created) =>
                Effect.sync(() => {
                    if (!created.isDestroyed()) created.destroy()
                }),
        )

        const overlays = createOverlays(win, yield* makePusher(pushes))
        yield* Effect.addFinalizer(() => Effect.sync(() => overlays.closeAll()))

        // In fullscreen the shell hides both bars: the page takes the whole window.
        let fullscreen = win.isFullScreen()
        const shell = createShell(
            win,
            () => settings,
            () => fullscreen,
            (edge) => {
                run(pushes.push("shellEdge", edge))
            },
        )
        yield* pushes.attach(shell.view.webContents)

        const views = new Map<ViewHandle, WebContentsView>()
        const viewOf = (handle: ViewHandle): WebContentsView | undefined => views.get(handle)

        const viewBounds = (): Electron.Rectangle => {
            const { width, height } = win.getContentBounds()
            const insets = shell.insets()
            const frame = fullscreen ? 0 : FRAME_INSET
            const leftFrame = insets.left > 0 ? 0 : frame
            const bottomFrame = insets.bottom > 0 ? 0 : frame
            return {
                x: insets.left + leftFrame,
                y: frame,
                width: Math.max(0, width - insets.left - leftFrame - frame),
                height: Math.max(0, height - insets.bottom - frame - bottomFrame),
            }
        }

        const layoutViews = (): void => {
            if (win.isDestroyed()) return
            const bounds = viewBounds()
            for (const view of views.values()) {
                if (!win.contentView.children.includes(view)) continue
                view.setBorderRadius(fullscreen ? 0 : FRAME_RADIUS)
                view.setBounds(bounds)
            }
        }

        win.on("resize", () => {
            shell.layout()
            layoutViews()
        })
        const onFullscreen = (next: boolean): void => {
            fullscreen = next
            run(pushes.push("fullscreen", next))
            shell.layout()
            layoutViews()
        }
        win.on("enter-full-screen", () => onFullscreen(true))
        win.on("leave-full-screen", () => onFullscreen(false))
        const updateBackground = (): void => {
            if (!win.isDestroyed()) win.setBackgroundColor(windowBackground(settings))
            for (const view of views.values()) {
                if (!view.webContents.isDestroyed())
                    view.setBackgroundColor(windowBackground(settings))
            }
        }
        nativeTheme.on("updated", updateBackground)
        yield* Effect.addFinalizer(() =>
            Effect.sync(() => nativeTheme.off("updated", updateBackground)),
        )
        // Showing or hiding a bar changes how much of the window the page gets.
        yield* settingsStore.changes.pipe(
            Stream.runForEach((next) =>
                Effect.sync(() => {
                    settings = next
                    updateBackground()
                    layoutViews()
                }),
            ),
            Effect.forkScoped,
        )
        // Tab views close with the window.
        yield* Effect.addFinalizer(() =>
            Effect.sync(() => {
                for (const view of views.values()) {
                    if (!view.webContents.isDestroyed()) view.webContents.close()
                }
                views.clear()
            }),
        )

        const createView = (tabId: ViewHandle["tabId"], sessionKey: SessionKey) =>
            Effect.gen(function* () {
                const view = new WebContentsView({
                    webPreferences: {
                        session: yield* sessionFor(sessionKey),
                        preload: scrollPreloadPath,
                    },
                })
                view.setBackgroundColor(windowBackground(settings))
                // Give background views real viewport bounds before loadURL runs,
                // so pages opened in background tabs do not load inside a 0x0 viewport.
                if (!win.isDestroyed()) view.setBounds(viewBounds())
                const { webContents } = view
                const handle: ViewHandle = { tabId, sessionKey, webContents }
                const openChild = (url: string, disposition: string): void =>
                    offer({
                        kind: "openChild",
                        tabId,
                        url,
                        // Background opens must not steal focus from the originating tab.
                        background: disposition === "background-tab",
                    })
                // Script-opened popups (OAuth / "Sign in with Google", payment flows) stay real windows
                // sharing the opener's Container session so `window.open()` and `window.opener` keep working.
                // Plain target=_blank and ctrl+click become child tabs of the opener.
                const handleWindowOpen = ({
                    url,
                    disposition,
                    features,
                }: Electron.HandlerDetails): Electron.WindowOpenHandlerResponse => {
                    if (isPopupWindow(url, disposition, features)) {
                        return {
                            action: "allow",
                            overrideBrowserWindowOptions: {
                                backgroundColor: windowBackground(settings),
                                autoHideMenuBar: true,
                                webPreferences: {
                                    session: webContents.session,
                                    sandbox: true,
                                    contextIsolation: true,
                                    nodeIntegration: false,
                                },
                            },
                        }
                    }
                    openChild(url, disposition)
                    return { action: "deny" }
                }
                webContents.setWindowOpenHandler(handleWindowOpen)
                webContents.on("did-create-window", (childWindow) => {
                    childWindow.setMenuBarVisibility(false)
                    childWindow.webContents.setWindowOpenHandler(handleWindowOpen)
                })
                // Every file:// navigation (a dropped file, a link on a local page) becomes a child tab.
                webContents.on("will-navigate", (event, url) => {
                    if (!url.startsWith("file://")) return
                    event.preventDefault()
                    openChild(url, "foreground-tab")
                })
                webContents.on("context-menu", (_event, params) => {
                    buildContextMenu(params, webContents, {
                        openLink: openChild,
                        download: (url) => {
                            if (url.startsWith("blob:")) {
                                run(Effect.logDebug("Skipping a blob: download", url))
                                return
                            }
                            if (url.length > 0) webContents.downloadURL(url)
                        },
                    }).popup()
                })
                webContents.on("page-title-updated", (_event, title) =>
                    offer({ kind: "title", tabId, title }),
                )
                webContents.on("did-navigate", (_event, url) =>
                    offer({ kind: "navigated", tabId, url }),
                )
                webContents.on("did-navigate-in-page", (_event, url) =>
                    offer({ kind: "navigatedInPage", tabId, url }),
                )
                webContents.on("page-favicon-updated", (_event, icons) => {
                    // "data:," is Chromium's marker for "this page has no favicon".
                    const favicon = icons.filter((icon) => icon !== "data:,").at(-1) ?? null
                    offer({ kind: "favicon", tabId, favicon })
                })
                // `arbor://` pages run the Arbor preload, so they get pushes (the settings page needs them).
                if (sessionKey.kind === "internal") yield* pushes.attach(webContents)
                webContents.setZoomMode("isolated") // keeps each page's zoom to itself
                shell.watchEdges(view)
                views.set(handle, view)
                return handle
            })

        const handle: WindowHandle = {
            native: win,
            overlays,
            closed: Deferred.await(closed),
            // Shown once the shell has painted, so the window does not open blank.
            loadShell: Effect.tryPromise(() => loadRenderer(shell.view.webContents)).pipe(
                Effect.catchCause((cause) => Effect.logError("Shell failed to load", cause)),
                Effect.andThen(
                    Effect.sync(() => {
                        if (win.isDestroyed()) return
                        win.maximize()
                        win.show()
                        if (process.env.VITE_DEV_SERVER_URL) {
                            shell.view.webContents.openDevTools({ mode: "detach" })
                        }
                    }),
                ),
            ),
            createView,
            show: (target) =>
                Effect.gen(function* () {
                    const view = viewOf(target)
                    if (!view || win.isDestroyed()) return
                    for (const other of views.values()) {
                        if (other !== view) win.contentView.removeChildView(other)
                    }
                    win.contentView.addChildView(view)
                    shell.restack()
                    layoutViews()
                    if (win.isFocused()) view.webContents.focus()
                    yield* extensions.attachTab(win, view.webContents)
                }),
            close: (target) =>
                Effect.sync(() => {
                    const view = viewOf(target)
                    if (!view) return
                    views.delete(target)
                    if (!win.isDestroyed()) win.contentView.removeChildView(view)
                    if (!view.webContents.isDestroyed()) view.webContents.close()
                }),
            load: (target, url) =>
                Effect.gen(function* () {
                    const view = viewOf(target)
                    if (!view) return
                    // A chrome-extension:// page is refused until its extension is installed.
                    if (url.startsWith("chrome-extension://")) {
                        yield* extensions.ready(view.webContents.session)
                    }
                    // A view closed while waiting never loads.
                    if (viewOf(target) !== view) return
                    yield* loadUrl(view, url)
                }),
            focus: Effect.sync(() => {
                if (win.isDestroyed()) return
                if (win.isMinimized()) win.restore()
                win.show()
                win.focus()
            }),
            history: (target, step) =>
                Effect.sync(() => {
                    const contents = viewOf(target)?.webContents
                    if (!contents || contents.isDestroyed()) return
                    if (step === "reload") contents.reload()
                    else if (step === "back") contents.navigationHistory.goBack()
                    else contents.navigationHistory.goForward()
                }),
            viewEvents: Stream.fromQueue(events),
            raiseShell: (raised) => Effect.sync(() => shell.setRaised(raised)),
            setWindowButtons: (shown) =>
                Effect.sync(() => {
                    if (win.isDestroyed()) return
                    if (process.platform === "darwin") win.setWindowButtonVisibility(shown)
                    else win.setTitleBarOverlay({ height: shown ? TITLEBAR_HEIGHT : 0 })
                }),
            focusShell: Effect.sync(() => shell.focus()),
        }

        return handle
    })

    // `app` outlives every scope, so its listeners are removed when the stream ends.
    // A plain relaunch (double-clicking the app) opens nothing, it only comes forward.
    const relaunches = Stream.callback<ReadonlyArray<string>>((queue) =>
        Effect.acquireRelease(
            Effect.sync(() => {
                const onRelaunch = (_event: unknown, commandLine: string[]): void => {
                    Queue.offerUnsafe(queue, urlsFromCommandLine(commandLine.slice(1)))
                }
                app.on("second-instance", onRelaunch)
                const unsubscribe = subscribeOpenUrls((batch) => Queue.offerUnsafe(queue, batch))
                // First launch's own arguments
                const initial = initialLaunchUrls()
                if (initial.length > 0) Queue.offerUnsafe(queue, initial)
                return () => {
                    app.off("second-instance", onRelaunch)
                    unsubscribe()
                }
            }),
            (cleanup) => Effect.sync(cleanup),
        ),
    )

    return {
        open,
        relaunches,
        setMenu: (model, run) =>
            Effect.sync(() =>
                Menu.setApplicationMenu(Menu.buildFromTemplate(menuTemplate(model, run))),
            ),
    }
})

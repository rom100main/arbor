// Runs in extension contexts (frames + service workers).
// Fixes MV3 gaps that make background scripts crash while evaluating
// (Electron reports that as "Service worker registration failed. Status code: 15"):
//
// 1. Electron exposes a partial `browser` global
//    (runtime.id but no `permissions` etc.).
//    webextension-polyfill adopts it as-is when `browser.runtime.id` exists,
//    so anything it lacks becomes a crash
//    (e.g. an extension reading `browser.permissions.onAdded`).
//    Copy missing namespaces over from the fully-populated `chrome`,
//    and merge missing methods onto an existing partial `permissions` object.
// 2. `chrome.permissions.onAdded`/`onRemoved` are missing from the electron-chrome-extensions API surface;
//     stub them so listeners don't throw (they never fire, which is expected for unsupported APIs).
// 3. `permissions.contains({ origins })` in electron-chrome-extensions is exact-string equality,
//     so a granted `https://*/*` does not cover `https://some.com/*` (Chrome does).
//     Wrap `contains` to fall back to match-pattern subsumption,
//     answering both the callback and promise call styles like Chrome.
// 4. electron-chrome-extensions ends its preload with `Object.freeze(chrome)`.
//     A frozen `chrome` breaks lazy native APIs (`Failed to create API on Chrome object`)
//     and polyfills that assign `chrome.contentScripts` / `chrome.scripting` etc.
//     ("Cannot add property contentScripts, object is not extensible"),
//     which fails MV3 service-worker registration.
//     Replace the frozen globals with unfrozen clones before anything else.
//     Namespaces are shared by reference, so IPC still works.
// 5. Electron has no `chrome.proxy`.
//     Build it here over the library's own `crx-msg` router (main side: `ExtensionProxy`),
//     so extensions with the "proxy" permission can route the browser through a VPN.
//     The extension id is captured once, before extension scripts run,
//     so main-world code cannot invoke handlers as another extension.
// 6. `chrome.action.setIcon` accepts absolute chrome-extension:// URLs,
//     but the library resolves icon paths strictly relative to the extension root.
//     Wrap setIcon to rewrite this extension's absolute URLs to relative paths.
// 7. Electron native `chrome.webRequest` binding never fires any event.
//     Replace it: `onAuthRequired` answers proxy authentication challenges
//     (main side: `ExtensionWebRequest`), the other events are stubs,
//     exactly like the native ones.
//

import { contextBridge, ipcRenderer } from "electron"

import { originsCoveredBy } from "../../shared/match-patterns"

type ApiNamespace = Record<string, Record<string, unknown> | undefined>
type ExtensionGlobals = {
    chrome?: ApiNamespace
    browser?: ApiNamespace
    close?: unknown
    open?: unknown
    setTimeout?: unknown
    arborCloseWrapped?: boolean
    arborOpenWrapped?: boolean
}
type OriginsCoveredBy = (granted: readonly string[], requested: readonly string[]) => boolean

/** The library's router, as reached from an extension context. */
type ProxyBridge = {
    readonly invoke: (extensionId: string, fnName: string, ...args: unknown[]) => Promise<unknown>
    readonly listen: (
        extensionId: string,
        eventName: string,
        callback: (...args: unknown[]) => void,
    ) => void
    readonly unlisten: (
        extensionId: string,
        eventName: string,
        callback: (...args: unknown[]) => void,
    ) => void
}

// ipcRenderer wrappers keep their own per-callback listener references,
// so removeListener removes what addListener added.
const makeBridge = (): ProxyBridge => {
    const wrappers = new Map<
        string,
        Map<(...args: unknown[]) => void, (event: unknown, ...args: unknown[]) => void>
    >()
    return {
        invoke: (extensionId, fnName, ...args) =>
            ipcRenderer.invoke("crx-msg", extensionId, fnName, ...args),
        listen: (extensionId, eventName, callback) => {
            ipcRenderer.send("crx-add-listener", extensionId, eventName)
            const wrapper = (_event: unknown, ...args: unknown[]) => callback(...args)
            let byCallback = wrappers.get(eventName)
            if (!byCallback) {
                byCallback = new Map()
                wrappers.set(eventName, byCallback)
            }
            byCallback.set(callback, wrapper)
            ipcRenderer.on(`crx-${eventName}`, wrapper)
        },
        unlisten: (extensionId, eventName, callback) => {
            ipcRenderer.send("crx-remove-listener", extensionId, eventName)
            const wrapper = wrappers.get(eventName)?.get(callback)
            if (wrapper) {
                ipcRenderer.removeListener(`crx-${eventName}`, wrapper)
                wrappers.get(eventName)?.delete(callback)
            }
        },
    }
}

const patchMainWorld = function patchMainWorld(
    coveredBy: OriginsCoveredBy,
    directBridge?: ProxyBridge,
): void {
    // globalThis is referenced inside the function body (never hoisted out):
    // this function is evaluated in the extension's main world.
    const globals = globalThis as typeof globalThis &
        ExtensionGlobals & { arborCrxBridge?: ProxyBridge }

    const bridge: ProxyBridge | undefined = directBridge ?? globals.arborCrxBridge
    if (globals.arborCrxBridge) {
        try {
            delete globals.arborCrxBridge
        } catch {
            // Non-configurable, leave it, the id is the extension's own anyway.
        }
    }

    const unfreezeGlobal = (key: "chrome" | "browser"): void => {
        const value = globals[key]
        if (!value || typeof value !== "object" || Object.isExtensible(value)) return
        // Shallow freeze only: copy descriptors onto a fresh extensible object.
        const clone: ApiNamespace = {}
        for (const name of Reflect.ownKeys(value)) {
            const descriptor = Object.getOwnPropertyDescriptor(value, name)
            if (descriptor) {
                try {
                    Object.defineProperty(clone, name, {
                        ...descriptor,
                        configurable: true,
                        ...(descriptor.writable !== undefined ? { writable: true } : {}),
                    })
                } catch {
                    // Skip a single uncopyable property.
                }
            }
        }
        try {
            Reflect.set(globals, key, clone)
        } catch {
            // Read-only global binding; try the descriptor below.
        }
        if (Reflect.get(globals, key) !== clone) {
            try {
                Object.defineProperty(globals, key, {
                    value: clone,
                    writable: true,
                    configurable: true,
                    enumerable: true,
                })
            } catch {
                // Non-configurable global; leave the frozen one in place.
            }
        }
    }
    unfreezeGlobal("chrome")
    unfreezeGlobal("browser")

    const chromeApi = globals.chrome
    const browserApi = globals.browser

    const stubEvent = (): unknown => ({
        addListener: (): void => undefined,
        removeListener: (): void => undefined,
        hasListener: (): boolean => false,
    })

    // Extensions may fire-and-forget tabs.create/window.open then autoClose (window.close) in the same tick.
    // Delay close so the IPC can reach main.
    try {
        const originalClose = globals.close
        if (typeof originalClose === "function" && !globals.arborCloseWrapped) {
            const delayedClose = function delayedClose(): void {
                globals.setTimeout(() => {
                    Reflect.apply(originalClose, globals, [])
                }, 250)
            }
            globals.close = delayedClose
            globals.arborCloseWrapped = true
        }
    } catch {
        // Non-configurable; leave native close alone.
    }

    // Fills gaps in a `permissions` namespace:
    // create it if missing, merge methods from a fuller source object,
    // stub missing onAdded/onRemoved, and wrap contains() with match-pattern subsumption
    // (exact equality misses https://*/* covering https://some.com/*).
    const wrapPermissions = (ns: ApiNamespace, source?: ApiNamespace): void => {
        if (!ns.permissions) {
            try {
                ns.permissions = {}
            } catch {
                return
            }
        }
        const permissions = ns.permissions as Record<string, unknown> | undefined
        if (!permissions) return

        // Merge methods from chrome.permissions when browser.permissions is a partial stub.
        const sourcePermissions = source?.permissions
        if (sourcePermissions) {
            for (const key of Object.getOwnPropertyNames(sourcePermissions)) {
                if (permissions[key] === undefined) {
                    try {
                        permissions[key] = sourcePermissions[key]
                    } catch {
                        // Frozen namespace; nothing to do.
                    }
                }
            }
        }

        for (const event of ["onAdded", "onRemoved"]) {
            if (!permissions[event]) {
                try {
                    permissions[event] = stubEvent()
                } catch {
                    // Frozen namespace; nothing to do.
                }
            }
        }

        const originalContains = permissions.contains
        if (typeof originalContains === "function" && !permissions.arborContainsWrapped) {
            const readOrigins = (value: unknown): readonly string[] => {
                if (typeof value !== "object" || value === null || !("origins" in value)) {
                    return []
                }
                const { origins } = value
                if (!Array.isArray(origins)) return []
                return origins.filter((item): item is string => typeof item === "string")
            }
            const coveredByRequest = async (request: {
                permissions?: string[]
                origins?: string[]
            }): Promise<boolean> => {
                const raw = await Promise.resolve(
                    Reflect.apply(originalContains, permissions, [request]),
                )
                return raw !== false || !request.origins?.length
                    ? raw !== false
                    : await (async (): Promise<boolean> => {
                          const getAll = permissions.getAll
                          if (typeof getAll !== "function") return false
                          try {
                              const current = await Promise.resolve(
                                  Reflect.apply(getAll, permissions, []),
                              )
                              return coveredBy(readOrigins(current), request.origins!)
                          } catch {
                              return false
                          }
                      })()
            }
            // Chrome answers both call styles, the library's original does too.
            const wrapped = (
                request: {
                    permissions?: string[]
                    origins?: string[]
                },
                callback?: (result: boolean) => void,
            ): unknown => {
                if (typeof callback !== "function") return coveredByRequest(request)
                void (async (): Promise<void> => {
                    let covered = false
                    try {
                        covered = await coveredByRequest(request)
                    } catch {
                        covered = false
                    }
                    callback(covered)
                })()
                return undefined
            }
            try {
                permissions.contains = wrapped
                permissions.arborContainsWrapped = true
            } catch {
                // Frozen namespace; leave original contains in place.
            }
        }
    }

    if (chromeApi) wrapPermissions(chromeApi)

    // `chrome.proxy` over the library's router.
    // The id is captured now, during preload,
    // before any extension script can swap `chrome.runtime`.
    const runtime = chromeApi?.runtime as { id?: unknown; lastError?: unknown } | undefined
    const extensionId = typeof runtime?.id === "string" ? runtime.id : null
    if (chromeApi && runtime && extensionId && bridge) {
        const withLastError = (
            message: string | null,
            callback: (result?: unknown) => void,
            result?: unknown,
        ): void => {
            if (!callback) return
            if (message !== null) {
                try {
                    runtime.lastError = { message }
                } catch {
                    // Non-writable runtime, the error is only logged then.
                }
            }
            try {
                callback(result)
            } finally {
                if (message !== null) {
                    try {
                        delete runtime.lastError
                    } catch {
                        // Leave it, the next API call overwrites it.
                    }
                }
            }
        }
        const invokeSetting = (
            fnName: string,
            details: unknown,
            callback?: (result?: unknown) => void,
        ): void => {
            void (async (): Promise<void> => {
                let message: string | null = null
                let result: unknown
                try {
                    result = await bridge.invoke(extensionId, fnName, details)
                } catch (error) {
                    message =
                        typeof error === "object" && error !== null && "message" in error
                            ? String(error.message)
                            : "Proxy settings call failed"
                }
                try {
                    withLastError(message, callback ?? (() => undefined), result)
                } catch {
                    // An extension callback throwing is the extension's error, not ours.
                }
            })()
        }
        const crxEvent = (eventName: string): unknown => {
            const listeners = new Set<(...args: unknown[]) => void>()
            return {
                addListener: (callback: (...args: unknown[]) => void): void => {
                    listeners.add(callback)
                    bridge.listen(extensionId, eventName, callback)
                },
                removeListener: (callback: (...args: unknown[]) => void): void => {
                    listeners.delete(callback)
                    bridge.unlisten(extensionId, eventName, callback)
                },
                hasListener: (callback: (...args: unknown[]) => void): boolean =>
                    listeners.has(callback),
            }
        }
        const proxyApi: Record<string, unknown> = {
            settings: {
                set: (details: unknown, callback?: (result?: unknown) => void): void =>
                    invokeSetting("proxy.settings.set", details, callback),
                get: (details: unknown, callback?: (result?: unknown) => void): void =>
                    invokeSetting("proxy.settings.get", details, callback),
                clear: (details: unknown, callback?: (result?: unknown) => void): void =>
                    invokeSetting("proxy.settings.clear", details, callback),
                onChange: crxEvent("proxy.settings.onChange"),
            },
            onProxyError: crxEvent("proxy.onProxyError"),
        }
        try {
            Object.defineProperty(chromeApi, "proxy", {
                value: proxyApi,
                // Non-configurable: Chromium's native binding system lazily (re)creates native API objects
                // when the extension first accesses them,
                // which would overwrite this with its unimplemented native chrome.proxy.
                configurable: false,
                enumerable: true,
                writable: false,
            })
        } catch {
            // Non-configurable native binding on an uncloned chrome, leave it.
        }

        // `chrome.webRequest` over the library's router (main side: `ExtensionWebRequest`).
        // Electron native binding accepts listeners on every event but never fires any.
        // Only `onAuthRequired` is implemented (proxy authentication, always asyncBlocking),
        // the other events are stubs exactly like the native ones, so registrations keep working.
        const stubWebRequestEvent = (): unknown => ({
            addListener: (): void => undefined,
            removeListener: (): void => undefined,
            hasListener: (): boolean => false,
        })
        const authRequiredEvent = (): unknown => {
            const wrapped = new Map<
                (details: unknown, respond: (response: unknown) => void) => void,
                (details: unknown, requestId: unknown) => void
            >()
            return {
                addListener: (
                    callback: (details: unknown, respond: (response: unknown) => void) => void,
                ): void => {
                    const listener = (details: unknown, requestId: unknown): void => {
                        callback(details, (response) => {
                            void bridge.invoke(
                                extensionId,
                                "webRequest.authRespond",
                                requestId,
                                response,
                            )
                        })
                    }
                    wrapped.set(callback, listener)
                    bridge.listen(extensionId, "webRequest.onAuthRequired", listener)
                    void bridge.invoke(
                        extensionId,
                        "webRequest.listen",
                        "webRequest.onAuthRequired",
                    )
                },
                removeListener: (
                    callback: (details: unknown, respond: (response: unknown) => void) => void,
                ): void => {
                    const listener = wrapped.get(callback)
                    if (!listener) return
                    wrapped.delete(callback)
                    bridge.unlisten(extensionId, "webRequest.onAuthRequired", listener)
                    void bridge.invoke(
                        extensionId,
                        "webRequest.unlisten",
                        "webRequest.onAuthRequired",
                    )
                },
                hasListener: (
                    callback: (details: unknown, respond: (response: unknown) => void) => void,
                ): boolean => wrapped.has(callback),
            }
        }
        const webRequestApi: Record<string, unknown> = {
            onAuthRequired: authRequiredEvent(),
            onBeforeRequest: stubWebRequestEvent(),
            onBeforeSendHeaders: stubWebRequestEvent(),
            onSendHeaders: stubWebRequestEvent(),
            onHeadersReceived: stubWebRequestEvent(),
            onBeforeRedirect: stubWebRequestEvent(),
            onResponseStarted: stubWebRequestEvent(),
            onCompleted: stubWebRequestEvent(),
            onErrorOccurred: stubWebRequestEvent(),
        }
        try {
            Object.defineProperty(chromeApi, "webRequest", {
                value: webRequestApi,
                // Same lazy-native-recreation protection as chrome.proxy.
                configurable: false,
                enumerable: true,
                writable: false,
            })
        } catch {
            // Non-configurable native binding on an uncloned chrome, leave it.
        }
    }

    // `chrome.action.setIcon` accepts absolute chrome-extension:// URLs
    // (Chrome resolves them against the extension root).
    // The library resolves icon paths strictly relative to the extension root,
    // so an absolute URL yields a nonexistent file and the toolbar icon 400s.
    // Rewrite this extension's absolute URLs to relative paths.
    const wrapSetIcon = (ns: ApiNamespace): void => {
        if (!extensionId) return
        const prefix = `chrome-extension://${extensionId}/`
        const rewrite = (value: unknown): unknown => {
            if (typeof value === "string") {
                return value.startsWith(prefix) ? value.slice(prefix.length) : value
            }
            if (typeof value === "object" && value !== null) {
                const mapped: Record<string, unknown> = {}
                for (const [size, path] of Object.entries(value)) {
                    mapped[size] =
                        typeof path === "string" && path.startsWith(prefix)
                            ? path.slice(prefix.length)
                            : path
                }
                return mapped
            }
            return value
        }
        for (const key of ["action", "browserAction"]) {
            const action = ns[key]
            const setIcon = action?.setIcon
            if (!action || typeof setIcon !== "function" || action.arborSetIconWrapped) continue
            const wrapped = (details: Record<string, unknown>, ...rest: unknown[]): unknown =>
                Reflect.apply(setIcon, action, [
                    details && typeof details.path !== "undefined"
                        ? { ...details, path: rewrite(details.path) }
                        : details,
                    ...rest,
                ])
            try {
                action.setIcon = wrapped
                action.arborSetIconWrapped = true
            } catch {
                // Frozen namespace; the absolute path reaches the library as-is.
            }
        }
    }

    if (chromeApi) wrapSetIcon(chromeApi)

    if (chromeApi && browserApi) {
        for (const key of Object.getOwnPropertyNames(chromeApi)) {
            if (browserApi[key] === undefined) {
                try {
                    Object.defineProperty(browserApi, key, {
                        value: chromeApi[key],
                        configurable: true,
                        enumerable: true,
                        writable: true,
                    })
                } catch {
                    // Frozen or sealed global; nothing to do.
                }
            }
        }
        wrapPermissions(browserApi, chromeApi)
        wrapSetIcon(browserApi)
    }

    // Electron's partial browser.tabs may lack create, fall back to chrome's.
    if (browserApi?.tabs && chromeApi?.tabs && browserApi.tabs.create === undefined) {
        try {
            browserApi.tabs.create = chromeApi.tabs.create
        } catch {
            // ignore
        }
    }

    // Electron's native `browser.tabs`/`browser.windows` consult Chromium's tab strip,
    // which WebContentsViews never join, so they return no tabs.
    // The crx `chrome.tabs`/`chrome.windows` read Arbor's mirrored store.
    // webextension-polyfill adopts the native `browser` global as-is when it is a plain object,
    // so its `browser.tabs.query` saw an empty tab list.
    // `browser.proxy`/`browser.webRequest` are native bindings Electron does not implement,
    // and extensions address them through the `browser` global,
    // so those must point at the working chrome versions too, not stay native.
    // Other namespaces stay native (i18n, runtime, ...).
    if (chromeApi && browserApi) {
        for (const key of ["tabs", "windows", "proxy", "webRequest"]) {
            const chromeNs = chromeApi[key]
            if (chromeNs && browserApi[key] !== chromeNs) {
                try {
                    Object.defineProperty(browserApi, key, {
                        value: chromeNs,
                        configurable: true,
                        enumerable: true,
                        writable: true,
                    })
                } catch {
                    try {
                        browserApi[key] = chromeNs
                    } catch {
                        // Frozen namespace; leave the native one in place.
                    }
                }
            }
        }
    }
}

// Never patch ordinary web pages or third-party iframes:
// mutating `window.close` or `window.chrome` in a page's main world breaks native-API integrity checks
// (like Cloudflare Turnstile, Google BotGuard) and is only ever needed in extension contexts.
const isExtensionContext =
    process.type === "service-worker" ||
    (typeof location !== "undefined" && location.href.startsWith("chrome-extension://"))

if (isExtensionContext) {
    if ("executeInMainWorld" in contextBridge) {
        // Sandboxed preload world: patch the world the extension script runs in.
        // Never let a patch failure take down the whole preload (MV3 SW registration).
        try {
            contextBridge.exposeInMainWorld("arborCrxBridge", makeBridge())
            contextBridge.executeInMainWorld({
                func: patchMainWorld,
                args: [originsCoveredBy],
            })
        } catch (error) {
            console.error("[arbor] extension-shim executeInMainWorld failed:", error)
        }
    } else {
        try {
            patchMainWorld(originsCoveredBy, makeBridge())
        } catch (error) {
            console.error("[arbor] extension-shim patch failed:", error)
        }
    }
}

/**
 * `chrome.proxy` for extensions, backed by Electron's per-session `setProxy`.
 *
 * Chrome keeps one proxy config per profile.
 * Arbor keeps one per browser:
 * a set from any session's extension context applies to every session.
 * The config lives for the run only:
 * nothing is persisted, and uninstalling the controlling extension clears it, as Chrome does.
 *
 * Extension input is decoded against Chrome's own shapes and fails fast.
 */

import { Context, Effect, Layer, Schema } from "effect"
import type { Session } from "electron"
import type { ElectronChromeExtensions } from "electron-chrome-extensions"

import { decodeOr } from "../persistence/decode"

// --- Chrome's shapes, as an extension sends them (untrusted input)

/** `chrome.proxy.ProxyServer`: an object, or a "host:port" / "scheme://host:port" string. */
const ProxyServerSchema = Schema.Union([
    Schema.String,
    Schema.Struct({
        scheme: Schema.optionalKey(Schema.Literals(["http", "https", "quic", "socks4", "socks5"])),
        host: Schema.String,
        port: Schema.optionalKey(Schema.Number),
    }),
])
export type ProxyServer = typeof ProxyServerSchema.Type

/** `chrome.proxy.ProxyRules`. */
const ProxyRulesSchema = Schema.Struct({
    singleProxy: Schema.optionalKey(ProxyServerSchema),
    proxyList: Schema.optionalKey(Schema.Array(ProxyServerSchema)),
    bypassList: Schema.optionalKey(Schema.Array(Schema.String)),
    http: Schema.optionalKey(ProxyServerSchema),
    https: Schema.optionalKey(ProxyServerSchema),
    ftp: Schema.optionalKey(ProxyServerSchema),
    socks: Schema.optionalKey(ProxyServerSchema),
})
export type ProxyRules = typeof ProxyRulesSchema.Type

/** `chrome.proxy.ProxyConfig`. */
const ProxyConfigSchema = Schema.Struct({
    mode: Schema.Literals(["direct", "auto_detect", "pac_script", "fixed_servers", "system"]),
    rules: Schema.optionalKey(ProxyRulesSchema),
    pacScript: Schema.optionalKey(
        Schema.Struct({
            url: Schema.optionalKey(Schema.String),
            data: Schema.optionalKey(Schema.String),
        }),
    ),
})
export type ProxyConfig = typeof ProxyConfigSchema.Type

/** `chrome.proxy.settings.set` details. `scope` is accepted and ignored: Arbor has one scope. */
const SetDetailsSchema = Schema.Struct({
    value: ProxyConfigSchema,
    scope: Schema.optionalKey(Schema.Literals(["regular", "incognito_persistent"])),
})

/** An extension's proxy config, or null when it does not match Chrome's shapes. */
export const decodeProxyConfig = decodeOr(ProxyConfigSchema)

/** The details `chrome.proxy.settings.get` answers with. */
export interface ProxySettingsDetails {
    readonly value: ProxyConfig
    readonly levelOfControl:
        | "controllable_by_this_extension"
        | "controlled_by_this_extension"
        | "controlled_by_other_extensions"
    readonly incognitoSpecific: boolean
}

// --- mapping onto Electron

/** One `chrome.proxy.ProxyServer` as a Chromium proxy-rules entry. */
const serverString = (server: ProxyServer): string => {
    if (typeof server === "string") return server
    const scheme = server.scheme === undefined ? "" : `${server.scheme}://`
    const port = server.port === undefined ? "" : `:${server.port}`
    return `${scheme}${server.host}${port}`
}

/**
 * `chrome.proxy` rules as a Chromium proxy-rules string:
 * a single proxy, a comma-joined fallback list, or per-scheme `http=..;https=..` entries.
 * Null when no server is given (or every host is empty).
 */
export const proxyRulesString = (rules: ProxyRules): string | null => {
    if (rules.singleProxy !== undefined) {
        const single = serverString(rules.singleProxy)
        if (single !== "") return single
    }
    const list = rules.proxyList ?? []
    if (list.length > 0) {
        const joined = list.map(serverString).join(",")
        if (joined !== "") return joined
    }
    const perScheme: string[] = []
    for (const scheme of ["http", "https", "ftp", "socks"] as const) {
        const server = rules[scheme]
        if (server !== undefined) perScheme.push(`${scheme}=${serverString(server)}`)
    }
    return perScheme.length > 0 ? perScheme.join(";") : null
}

/** A decoded `chrome.proxy.ProxyConfig` as Electron's `session.setProxy` config, null when incomplete. */
export const toElectronProxyConfig = (config: ProxyConfig): Electron.ProxyConfig | null => {
    const { mode } = config
    // direct, system and auto_detect map one-to-one.
    if (mode === "direct" || mode === "system" || mode === "auto_detect") return { mode }
    if (mode === "pac_script") {
        const url = config.pacScript?.url
        if (url !== undefined && url !== "") return { mode: "pac_script", pacScript: url }
        const data = config.pacScript?.data
        if (data !== undefined && data !== "") {
            return {
                mode: "pac_script",
                pacScript: `data:application/x-ns-proxy-autoconfig;base64,${Buffer.from(data, "utf8").toString("base64")}`,
            }
        }
        return null
    }
    // fixed_servers: Electron wants one proxy-rules string.
    const proxyRules = config.rules === undefined ? null : proxyRulesString(config.rules)
    if (proxyRules === null) return null
    const bypassList = config.rules?.bypassList
    return {
        mode: "fixed_servers",
        proxyRules,
        ...(bypassList !== undefined && bypassList.length > 0
            ? { proxyBypassRules: bypassList.join(",") }
            : {}),
    }
}

// --- the service

/** The slice of the library's per-session router Arbor talks to (`ctx` is not in its public types). */
interface CrxRouter {
    readonly apiHandler: () => (
        name: string,
        callback: (
            event: { readonly extension: { readonly id: string } },
            ...args: unknown[]
        ) => unknown,
        opts?: { readonly permission?: string },
    ) => void
    readonly broadcastEvent: (eventName: string, ...args: unknown[]) => void
}

/** The two members Arbor calls on the library's router, the rest stays the library's. */
const isCrxRouter = (value: unknown): value is CrxRouter =>
    typeof value === "object" &&
    value !== null &&
    typeof (value as Partial<CrxRouter>).apiHandler === "function" &&
    typeof (value as Partial<CrxRouter>).broadcastEvent === "function"

const routerOf = (library: ElectronChromeExtensions): CrxRouter | null => {
    const ctx: unknown = Reflect.get(library, "ctx")
    if (typeof ctx !== "object" || ctx === null) return null
    // Keep the router itself: its methods need their `this`, so they must be called on it.
    const router: unknown = Reflect.get(ctx, "router")
    return isCrxRouter(router) ? router : null
}

export interface ExtensionProxyService {
    /** Route a session's `chrome.proxy` calls, and apply the current config to it. */
    readonly attach: (ses: Session, library: ElectronChromeExtensions) => Effect.Effect<void>
    /** Uninstall teardown: clear the config when the removed extension was the controller. */
    readonly release: (extensionId: string) => Effect.Effect<void>
}

const SYSTEM: ProxyConfig = { mode: "system" }

const makeProxy: Effect.Effect<ExtensionProxyService> = Effect.sync(() => {
    const routers = new Map<Session, CrxRouter>()
    let config: ProxyConfig | null = null
    let controller: string | null = null

    const settingsFor = (extensionId: string): ProxySettingsDetails => ({
        value: config ?? SYSTEM,
        levelOfControl:
            controller === null
                ? "controllable_by_this_extension"
                : controller === extensionId
                  ? "controlled_by_this_extension"
                  : "controlled_by_other_extensions",
        incognitoSpecific: false,
    })

    const applyTo = (
        ses: Session,
        electronConfig: Electron.ProxyConfig | null,
    ): Effect.Effect<void> =>
        Effect.tryPromise({
            try: () => ses.setProxy(electronConfig ?? { mode: "system" }),
            catch: (cause) => new Error("Failed to apply proxy config", { cause }),
        }).pipe(
            Effect.catchCause((cause) => Effect.logError("Failed to apply proxy config", cause)),
        )

    const applyEverywhere = (electronConfig: Electron.ProxyConfig | null): Effect.Effect<void> =>
        Effect.forEach([...routers.keys()], (ses) => applyTo(ses, electronConfig), {
            concurrency: "unbounded",
            discard: true,
        })

    // One broadcast for every listener, the level of control is the controller's.
    // Receiving extensions re-read via settings.get for their own perspective.
    const broadcastChange = (): void => {
        const details = settingsFor(controller ?? "")
        for (const router of routers.values()) {
            router.broadcastEvent("proxy.settings.onChange", details)
        }
    }

    const set = (extensionId: string, value: ProxyConfig): Effect.Effect<void> =>
        Effect.gen(function* () {
            config = value
            controller = extensionId
            yield* applyEverywhere(toElectronProxyConfig(value))
            broadcastChange()
        })

    const clear = (): Effect.Effect<void> =>
        Effect.gen(function* () {
            config = null
            controller = null
            yield* applyEverywhere(null)
            broadcastChange()
        })

    const attach = (ses: Session, library: ElectronChromeExtensions): Effect.Effect<void> =>
        Effect.sync(() => {
            const router = routerOf(library)
            if (!router || routers.has(ses)) return
            routers.set(ses, router)
            const handle = router.apiHandler()
            handle("proxy.settings.get", (event) => settingsFor(event.extension.id), {
                permission: "proxy",
            })
            handle(
                "proxy.settings.set",
                (event, details: unknown) => {
                    const request = decodeOr(SetDetailsSchema)(details)
                    if (request === null || toElectronProxyConfig(request.value) === null) {
                        throw new Error("Invalid proxy settings value")
                    }
                    return Effect.runPromise(set(event.extension.id, request.value))
                },
                { permission: "proxy" },
            )
            handle(
                "proxy.settings.clear",
                (event) => {
                    if (controller !== null && controller !== event.extension.id) {
                        throw new Error("Proxy settings are controlled by another extension")
                    }
                    return Effect.runPromise(clear())
                },
                { permission: "proxy" },
            )
            // A session created after the connect gets the same config.
            if (config) void Effect.runPromise(applyTo(ses, toElectronProxyConfig(config)))
        })

    const release = (extensionId: string): Effect.Effect<void> =>
        Effect.sync(() => {
            if (controller !== extensionId) return
            void Effect.runPromise(clear())
        })

    return { attach, release }
})

export class ExtensionProxy extends Context.Service<ExtensionProxy, ExtensionProxyService>()(
    "arbor.ExtensionProxy",
) {
    static readonly layer = Layer.effect(ExtensionProxy, makeProxy)
}

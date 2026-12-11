/**
 * `chrome.webRequest.onAuthRequired` for extensions, backed by Electron's `app.on('login')`.
 *
 * Electron injects a native `chrome.webRequest` binding but leaves its events unimplemented:
 * listeners register fine and never fire.
 * VPN extensions answer their proxy's authentication challenge through `onAuthRequired` (asyncBlocking),
 * so without it every tunneled request fails with 407 / ERR_TUNNEL_CONNECTION_FAILED.
 *
 * Only proxy authentication is routed (`authInfo.isProxy`):
 * the challenge travels to the extension's registered listener,
 * its answer comes back over the router,
 * and Electron's login callback receives the credentials.
 * The shim stubs the other webRequest events,
 * matching the native binding's never-firing behavior.
 */

import { Context, Effect, Layer, Schema } from "effect"
import { app, session, type Session } from "electron"
import type { ElectronChromeExtensions } from "electron-chrome-extensions"

import { decodeOr } from "../persistence/decode"
import { routerOf, type CrxRouter } from "./crx-router"

// --- Chrome's shapes, as an extension sends them (untrusted input)

/** `chrome.webRequest.BlockingResponse` as an `onAuthRequired` answer. */
const AuthResponseSchema = Schema.Struct({
    authCredentials: Schema.optionalKey(
        Schema.Struct({
            username: Schema.String,
            password: Schema.String,
        }),
    ),
    cancel: Schema.optionalKey(Schema.Boolean),
})
export type AuthResponse = typeof AuthResponseSchema.Type

/** An `onAuthRequired` answer as the extension sends it, or null when it matches no Chrome shape. */
export const decodeAuthResponse = decodeOr(AuthResponseSchema)

/** An `onAuthRequired` answer as Electron's login callback wants it: the credentials, or nothing to cancel. */
export const authResponseCredentials = (
    response: AuthResponse | null,
): { readonly username: string; readonly password: string } | null => {
    if (response?.cancel) return null
    const credentials = response?.authCredentials
    if (!credentials || credentials.username === "" || credentials.password === "") return null
    return credentials
}

// --- the service

/** The `chrome.webRequest.OnAuthRequiredDetails` Arbor fills in for a proxy challenge. */
interface AuthDetails {
    readonly requestId: string
    readonly url: string
    readonly isProxy: true
    readonly scheme: string
    readonly realm: string
    readonly challenger: { readonly host: string; readonly port: number }
}

export interface ExtensionWebRequestService {
    /** Route a session's `chrome.webRequest.onAuthRequired` challenges and answers. */
    readonly attach: (ses: Session, library: ElectronChromeExtensions) => Effect.Effect<void>
}

const AUTH_EVENT = "webRequest.onAuthRequired"
const LISTEN_FN = "webRequest.listen"
const UNLISTEN_FN = "webRequest.unlisten"
const RESPOND_FN = "webRequest.authRespond"
const AUTH_TIMEOUT_MILLIS = 20_000
/**
 * A challenge may have to wake a stopped service worker,
 * the first broadcast can then arrive before the extension finished booting and registered its listener.
 * Re-broadcast until something answers.
 */
const RESEND_MILLIS = 2_000

const makeWebRequest: Effect.Effect<ExtensionWebRequestService> = Effect.sync(() => {
    const routers = new Map<Session, CrxRouter>()
    // Listener count per session,
    // so a challenge with nobody to answer it fails fast instead of hanging on the timeout.
    const listeners = new Map<Session, number>()
    const pending = new Map<string, (response: AuthResponse | null) => void>()
    let nextRequestId = 0

    const attach = (ses: Session, library: ElectronChromeExtensions): Effect.Effect<void> =>
        Effect.sync(() => {
            const router = routerOf(library)
            if (!router || routers.has(ses)) return
            routers.set(ses, router)
            const handle = router.apiHandler()
            handle(
                LISTEN_FN,
                (_event, eventName: unknown) => {
                    if (eventName !== AUTH_EVENT) return
                    listeners.set(ses, (listeners.get(ses) ?? 0) + 1)
                },
                { permission: "webRequest" },
            )
            handle(
                UNLISTEN_FN,
                (_event, eventName: unknown) => {
                    if (eventName !== AUTH_EVENT) return
                    listeners.set(ses, Math.max(0, (listeners.get(ses) ?? 1) - 1))
                },
                { permission: "webRequest" },
            )
            handle(
                RESPOND_FN,
                (_event, requestId: unknown, response: unknown) => {
                    if (typeof requestId !== "string") return
                    // A shape Chrome would not send answers with nothing: cancel, not hang.
                    pending.get(requestId)?.(decodeAuthResponse(response))
                },
                { permission: "webRequest" },
            )
        })

    app.on("login", (event, webContents, responseDetails, authInfo, callback) => {
        if (!authInfo.isProxy) return
        const ses = webContents?.session ?? session.defaultSession
        const router = routers.get(ses)
        if (!router || (listeners.get(ses) ?? 0) === 0) return
        // Without preventDefault Electron cancels the authentication right away.
        event.preventDefault()
        const requestId = `arbor-auth-${nextRequestId++}`
        const details: AuthDetails = {
            requestId,
            url: responseDetails.url ?? "",
            isProxy: true,
            scheme: authInfo.scheme,
            realm: authInfo.realm,
            challenger: { host: authInfo.host, port: authInfo.port },
        }
        void (async (): Promise<void> => {
            const response = await new Promise<AuthResponse | null>((resolve) => {
                let settled = false
                const settle = (value: AuthResponse | null): void => {
                    if (settled) return
                    settled = true
                    clearInterval(resend)
                    resolve(value)
                }
                pending.set(requestId, settle)
                const resend = setInterval(() => {
                    router.broadcastEvent(AUTH_EVENT, details, requestId)
                }, RESEND_MILLIS)
                setTimeout(() => settle(null), AUTH_TIMEOUT_MILLIS)
                router.broadcastEvent(AUTH_EVENT, details, requestId)
            })
            pending.delete(requestId)
            const credentials = authResponseCredentials(response)
            callback(credentials?.username, credentials?.password)
        })()
    })

    return { attach }
})

export class ExtensionWebRequest extends Context.Service<
    ExtensionWebRequest,
    ExtensionWebRequestService
>()("arbor.ExtensionWebRequest") {
    static readonly layer = Layer.effect(ExtensionWebRequest, makeWebRequest)
}

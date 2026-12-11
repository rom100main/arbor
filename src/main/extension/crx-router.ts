/**
 * The slice of electron-chrome-extensions' per-session router Arbor talks to.
 * `ctx` is not in the library's public types, hence the reflective read.
 */

import type { ElectronChromeExtensions } from "electron-chrome-extensions"

export interface CrxRouter {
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
export const isCrxRouter = (value: unknown): value is CrxRouter =>
    typeof value === "object" &&
    value !== null &&
    typeof (value as Partial<CrxRouter>).apiHandler === "function" &&
    typeof (value as Partial<CrxRouter>).broadcastEvent === "function"

export const routerOf = (library: ElectronChromeExtensions): CrxRouter | null => {
    const ctx: unknown = Reflect.get(library, "ctx")
    if (typeof ctx !== "object" || ctx === null) return null
    // Keep the router itself: its methods need their `this`, so they must be called on it.
    const router: unknown = Reflect.get(ctx, "router")
    return isCrxRouter(router) ? router : null
}

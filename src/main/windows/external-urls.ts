/**
 * What the OS hands to Arbor because it is the default http(s) browser,
 * or the handler of a document type (pdf, images, text, html…).
 *
 * Each platform delivers them differently:
 * - macOS fires `open-url` / `open-file`, which can fire before `app.whenReady()`,
 *   so the listeners are registered at once,
 *   and events arriving before anyone subscribes wait in `pending`.
 * - Windows and Linux pass the URL or file path as a command-line argument:
 *   `process.argv` on the first launch,
 *   `second-instance`'s command line on later ones.
 */

import { existsSync } from "node:fs"
import { isAbsolute } from "node:path"

import { app } from "electron"

import { fileUrlFromPath } from "../../shared/url"

/** True for an `http://` / `https://` URL with a host. Only those become tabs. */
export const isBrowserUrl = (value: string): boolean => {
    if (value.length === 0) return false
    try {
        const url = new URL(value)
        return (url.protocol === "http:" || url.protocol === "https:") && url.host.length > 0
    } catch {
        return false
    }
}

/** A launch argument that names a file on disk: the OS opened a document with Arbor. */
const isFileArg = (value: string): boolean => isAbsolute(value) && existsSync(value)

/**
 * The browser URLs and document files in a launch argument list, in order, without duplicates.
 * The caller drops the executable first (`argv[0]`, `commandLine[0]`):
 * an existing path is a document to open, so the executable itself must not reach this list.
 * Flags and relative paths are neither.
 */
export const urlsFromCommandLine = (args: readonly string[]): string[] => {
    const urls: string[] = []
    const seen = new Set<string>()
    for (const arg of args) {
        const url = isBrowserUrl(arg) ? arg : isFileArg(arg) ? fileUrlFromPath(arg) : null
        if (url !== null && !seen.has(url)) {
            seen.add(url)
            urls.push(url)
        }
    }
    return urls
}

/** What the OS asked this launch to open (`process.argv` on Windows/Linux). */
export const initialLaunchUrls = (): string[] => urlsFromCommandLine(process.argv.slice(1))

/** URLs received so far that no subscriber has been handed yet. */
const pending: string[] = []
const listeners = new Set<(batch: string[]) => void>()
let captured = false

const flush = (): void => {
    if (listeners.size === 0 || pending.length === 0) return
    const batch = pending.splice(0)
    for (const listener of listeners) listener(batch)
}

/**
 * Register the macOS `open-url` and `open-file` listeners.
 * Must run before `app.whenReady()`:
 * a link or document that starts Arbor can fire before the app is ready.
 */
export const captureOpenUrlsEarly = (): void => {
    if (captured) return
    captured = true
    app.on("open-url", (event, url) => {
        event.preventDefault()
        if (!isBrowserUrl(url)) return
        pending.push(url)
        flush()
    })
    app.on("open-file", (event, path) => {
        event.preventDefault()
        if (path.length === 0) return
        pending.push(fileUrlFromPath(path))
        flush()
    })
}

/**
 * Hand every captured URL to `listener`, once each, including the ones captured before subscribing.
 * Returns an unsubscribe function.
 */
export const subscribeOpenUrls = (listener: (batch: string[]) => void): (() => void) => {
    listeners.add(listener)
    flush()
    return () => {
        listeners.delete(listener)
    }
}

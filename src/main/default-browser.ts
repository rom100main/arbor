/**
 * Make Arbor the OS default browser, and report whether it already is.
 *
 * The claim covers the `http` and `https` schemes and HTML documents:
 * - macOS and Windows go through Electron's `app.setAsDefaultProtocolClient`,
 *   which speaks LaunchServices / the Windows registry for the schemes
 *   (the packaged app declares those schemes at build time in electron-builder.yml).
 *   HTML documents are file types, not schemes: macOS offers Arbor for them
 *   through the declared document types (Info.plist) but has no API to claim them,
 *   while Windows' per-user registry does (see below).
 * - Linux has no such API:
 *   the default browser lives in the freedesktop `mimeapps.list` (`[Default Applications]`),
 *   and `xdg-settings` is the portable way to write it.
 *   We update both, best-effort, including `text/html`.
 */

import { execFileSync } from "node:child_process"
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import * as os from "node:os"
import * as path from "node:path"

import { app } from "electron"

export interface DefaultBrowserStatus {
    readonly isDefault: boolean
    readonly platform: NodeJS.Platform
}

const BROWSER_SCHEMES = ["http", "https"] as const

/**
 * Reverse-DNS desktop entry electron-builder installs.
 * Matches `appId` in electron-builder.yml and `desktopName` in package.json,
 * so Electron's app_id, the `.desktop` filename and the mimeapps entry agree.
 */
export const desktopEntryName = (): string => "dev.arbor.app.desktop"

const linuxMimeAppsPath = (): string =>
    path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), ".config"), "mimeapps.list")

/** The default handler for each scheme, from mimeapps.list, or null when unset. */
export const linuxDefaultHandlers = (content: string | null): Record<string, string | null> => {
    const out: Record<string, string | null> = {}
    if (content === null) return out
    let section = ""
    for (const rawLine of content.split("\n")) {
        const line = rawLine.trim()
        if (line.startsWith("[") && line.endsWith("]")) {
            section = line
            continue
        }
        if (section !== "[Default Applications]") continue
        const eq = line.indexOf("=")
        if (eq === -1) continue
        const key = line.slice(0, eq).trim()
        if (
            key === "x-scheme-handler/http" ||
            key === "x-scheme-handler/https" ||
            key === "text/html"
        ) {
            out[key] =
                line
                    .slice(eq + 1)
                    .split(";")[0]
                    .trim() || null
        }
    }
    return out
}

/** mimeapps.list content with Arbor first for the browser schemes, other content kept. */
export const mimeAppsWithDefault = (content: string | null, desktop: string): string => {
    const keys = ["x-scheme-handler/http", "x-scheme-handler/https", "text/html"]
    const lines = content === null ? [] : content.split("\n")
    let inDefault = false
    let insertAt = -1
    const seen = new Set<string>()
    const next: string[] = []
    for (let i = 0; i < lines.length; i++) {
        const rawLine = lines[i]
        const line = rawLine.trim()
        if (line.startsWith("[") && line.endsWith("]")) {
            inDefault = line === "[Default Applications]"
            if (inDefault && insertAt === -1) insertAt = next.length + 1
            next.push(rawLine)
            continue
        }
        if (inDefault && keys.some((key) => line.startsWith(`${key}=`))) {
            const key = line.slice(0, line.indexOf("=")).trim()
            if (seen.has(key)) continue
            seen.add(key)
            const rest = line
                .slice(line.indexOf("=") + 1)
                .split(";")
                .map((part) => part.trim())
                .filter((part) => part.length > 0 && part !== desktop)
            next.push(`${key}=${[desktop, ...rest].join(";")}`)
            continue
        }
        next.push(rawLine)
    }
    const missing = keys.filter((key) => !seen.has(key))
    if (insertAt === -1) {
        const body = next.join("\n").trim()
        const section = [
            "[Default Applications]",
            ...missing.map((key) => `${key}=${desktop}`),
        ].join("\n")
        return body.length > 0 ? `${body}\n\n${section}\n` : `${section}\n`
    }
    next.splice(insertAt, 0, ...missing.map((key) => `${key}=${desktop}`))
    return next.join("\n").endsWith("\n") ? next.join("\n") : `${next.join("\n")}\n`
}

const isDefaultOnLinux = (): boolean => {
    const file = linuxMimeAppsPath()
    if (!existsSync(file)) return false
    const handlers = linuxDefaultHandlers(readFileSync(file, "utf8"))
    const desktop = desktopEntryName()
    return (
        handlers["x-scheme-handler/http"] === desktop &&
        handlers["x-scheme-handler/https"] === desktop &&
        handlers["text/html"] === desktop
    )
}

const setDefaultOnLinux = (): boolean => {
    const file = linuxMimeAppsPath()
    mkdirSync(path.dirname(file), { recursive: true })
    const existing = existsSync(file) ? readFileSync(file, "utf8") : null
    writeFileSync(file, mimeAppsWithDefault(existing, desktopEntryName()))
    try {
        execFileSync("xdg-settings", ["set", "default-web-browser", desktopEntryName()], {
            stdio: "ignore",
        })
    } catch {
        // mimeapps.list is the source of truth; xdg-settings is best-effort.
    }
    return isDefaultOnLinux()
}

/**
 * Windows: HTML documents are file associations, not schemes,
 * so `app.setAsDefaultProtocolClient` cannot claim them.
 * The button writes the per-user registry itself:
 * a ProgId that opens Arbor, and the `.html` / `.htm` class defaults pointing at it.
 * Best-effort, like the Linux path:
 * an explicit choice the user made in Windows' own settings keeps precedence.
 */
const HTML_PROG_ID = "ArborHTML"
const HTML_EXTENSIONS = [".html", ".htm"] as const

const reg = (args: readonly string[]): string => execFileSync("reg", args, { encoding: "utf8" })

const setHtmlDefaultOnWindows = (): boolean => {
    try {
        const classes = "HKCU\\Software\\Classes"
        const exe = app.getPath("exe")
        reg([
            "add",
            `${classes}\\${HTML_PROG_ID}`,
            "/ve",
            "/t",
            "REG_SZ",
            "/d",
            "Arbor HTML Document",
            "/f",
        ])
        reg([
            "add",
            `${classes}\\${HTML_PROG_ID}\\DefaultIcon`,
            "/ve",
            "/t",
            "REG_SZ",
            "/d",
            `"${exe}",0`,
            "/f",
        ])
        reg([
            "add",
            `${classes}\\${HTML_PROG_ID}\\shell\\open\\command`,
            "/ve",
            "/t",
            "REG_SZ",
            "/d",
            `"${exe}" "%1"`,
            "/f",
        ])
        for (const ext of HTML_EXTENSIONS) {
            reg(["add", `${classes}\\${ext}`, "/ve", "/t", "REG_SZ", "/d", HTML_PROG_ID, "/f"])
        }
        return true
    } catch {
        return false
    }
}

const isHtmlDefaultOnWindows = (): boolean => {
    try {
        const classes = "HKCU\\Software\\Classes"
        return HTML_EXTENSIONS.every((ext) =>
            reg(["query", `${classes}\\${ext}`, "/ve"]).includes(HTML_PROG_ID),
        )
    } catch {
        return false
    }
}

/**
 * Whether Arbor is currently the default browser for http and https,
 * and for HTML documents where the OS lets an app claim them.
 */
export const getDefaultBrowserStatus = (): DefaultBrowserStatus => {
    const platform = process.platform
    const schemes = BROWSER_SCHEMES.every((scheme) => app.isDefaultProtocolClient(scheme))
    const isDefault =
        platform === "linux"
            ? isDefaultOnLinux()
            : platform === "win32"
              ? schemes && isHtmlDefaultOnWindows()
              : schemes
    return { isDefault, platform }
}

/**
 * Register Arbor as the default http(s) handler and HTML document handler.
 * Returns whether the OS accepted it and the check passes,
 * or false when registration failed.
 */
export const setDefaultBrowser = (): boolean => {
    if (process.platform === "linux") return setDefaultOnLinux()
    const schemesOk = BROWSER_SCHEMES.every((scheme) => app.setAsDefaultProtocolClient(scheme))
    const htmlOk = process.platform === "win32" ? setHtmlDefaultOnWindows() : true
    return schemesOk && htmlOk && getDefaultBrowserStatus().isDefault
}

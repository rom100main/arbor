/**
 * Chrome-compatible User-Agent normalization for Arbor.
 *
 * Keeps the exact bundled Chromium major version
 * (so User-Agent, Sec-CH-UA, navigator.userAgentData, and BoringSSL TLS stay consistent),
 * strips Electron and raw app product tokens case-insensitively,
 * applies Chromium's UA Reduction format (`Chrome/<major>.0.0.0`),
 * and appends `Arbor/<version>`
 * so Arbor identifies as a Chromium-based browser.
 */

const escapeRegExp = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")

export const chromeUserAgent = (raw: string, appName: string, appVersion: string): string => {
    const tokens = ["Electron", "Arbor"]
    const trimmedName = appName.trim()
    if (trimmedName && !tokens.some((token) => token.toLowerCase() === trimmedName.toLowerCase())) {
        tokens.push(trimmedName)
    }
    const tokenPattern = new RegExp(`\\s(?:${tokens.map(escapeRegExp).join("|")})/\\S+`, "gi")
    const base = raw
        .replace(tokenPattern, "")
        .replace(/\bChrome\/(\d+)\.\d+\.\d+\.\d+\b/g, "Chrome/$1.0.0.0")
        .replace(/\s{2,}/g, " ")
        .trim()
    const version = appVersion.trim()
    return version.length > 0 ? `${base} Arbor/${version}` : base
}

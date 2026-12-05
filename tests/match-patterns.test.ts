import { describe, expect, it } from "vite-plus/test"

import {
    matchPatternCovers,
    originsCoveredBy,
    parseMatchPattern,
} from "../src/shared/match-patterns"

describe("parseMatchPattern", () => {
    it("rejects invalid patterns", () => {
        expect(parseMatchPattern("not-a-pattern")).toBeNull()
        expect(parseMatchPattern("https://example.com")).toBeNull()
    })

    it("accepts ws and wss schemes", () => {
        expect(parseMatchPattern("ws://*/*")).not.toBeNull()
        expect(parseMatchPattern("wss://*/*")).not.toBeNull()
    })
})

describe("matchPatternCovers", () => {
    it("covers narrower host under https://*/* (Proton minimal origins)", () => {
        expect(matchPatternCovers("https://*/*", "https://account.proton.me/*")).toBe(true)
        expect(matchPatternCovers("https://*/*", "https://pass.proton.me/*")).toBe(true)
    })

    it("does not let http cover https or vice versa", () => {
        expect(matchPatternCovers("http://*/*", "https://example.com/*")).toBe(false)
        expect(matchPatternCovers("https://*/*", "http://example.com/*")).toBe(false)
    })

    it("scheme * covers http and https only", () => {
        expect(matchPatternCovers("*://*/*", "http://example.com/*")).toBe(true)
        expect(matchPatternCovers("*://*/*", "https://example.com/*")).toBe(true)
    })

    it("covers via <all_urls>", () => {
        expect(matchPatternCovers("<all_urls>", "https://example.com/*")).toBe(true)
    })

    it("does not cover a broader request with a narrower grant", () => {
        expect(matchPatternCovers("https://account.proton.me/*", "https://*/*")).toBe(false)
        expect(matchPatternCovers("https://account.proton.me/*", "https://pass.proton.me/*")).toBe(
            false,
        )
    })

    it("covers subdomains under *.example.com", () => {
        expect(matchPatternCovers("https://*.example.com/*", "https://www.example.com/*")).toBe(
            true,
        )
        expect(matchPatternCovers("https://*.example.com/*", "https://example.com/*")).toBe(true)
        expect(
            matchPatternCovers("https://*.example.com/*", "https://example.com.evil.com/*"),
        ).toBe(false)
    })

    it("covers paths under a /* prefix", () => {
        expect(
            matchPatternCovers("https://example.com/foo/*", "https://example.com/foo/bar/*"),
        ).toBe(true)
        expect(
            matchPatternCovers("https://example.com/foo/*", "https://example.com/foobar/*"),
        ).toBe(false)
    })

    it("covers a requested trailing wildcard under a granted bare path (Proton VPN manifest)", () => {
        // The Web Store ships host permissions without the /* suffix;
        // Chromium's URLPattern::Contains strips the requested wildcard,
        // so these grants cover the extension's runtime request.
        expect(matchPatternCovers("https://*/", "https://*/*")).toBe(true)
        expect(matchPatternCovers("https://*/", "https://account.proton.me/*")).toBe(true)
        expect(matchPatternCovers("http://*/", "http://*/*")).toBe(true)
        expect(matchPatternCovers("ftp://*/", "ftp://*/*")).toBe(true)
        expect(matchPatternCovers("ws://*/", "ws://*/*")).toBe(true)
        expect(matchPatternCovers("wss://*/", "wss://*/*")).toBe(true)
    })

    it("does not cover across schemes with bare-path grants", () => {
        expect(matchPatternCovers("https://*/", "http://*/*")).toBe(false)
        expect(matchPatternCovers("https://*/", "wss://*/*")).toBe(false)
    })
})

describe("originsCoveredBy", () => {
    it("false when any requested origin is uncovered", () => {
        expect(
            originsCoveredBy(["https://*/*"], ["https://a.example/*", "http://b.example/*"]),
        ).toBe(false)
    })

    it("covers the Proton VPN popup request with its manifest grants", () => {
        expect(
            originsCoveredBy(
                ["https://*/", "http://*/", "ftp://*/", "wss://*/", "ws://*/"],
                [
                    "http://*/*",
                    "https://*/*",
                    "ftp://*/*",
                    "ws://*/*",
                    "wss://*/*",
                    "https://account.protonvpn.com/*",
                    "https://account.proton.me/*",
                ],
            ),
        ).toBe(true)
    })
})

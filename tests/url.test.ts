import { describe, expect, it } from "vite-plus/test"

import { fileUrlFromPath, omniboxTarget } from "../src/shared/url"

describe("omniboxTarget", () => {
    it("upgrades a bare host to https", () => {
        expect(omniboxTarget("example.com")).toBe("https://example.com")
        expect(omniboxTarget("example.com/a/b")).toBe("https://example.com/a/b")
    })

    it("searches with the supplied template", () => {
        expect(omniboxTarget("hello world", "https://kagi.com/search?q=%s")).toBe(
            "https://kagi.com/search?q=hello%20world",
        )
    })

    it("falls back to the default engine when no template is given", () => {
        expect(omniboxTarget("hello")).toBe("https://duckduckgo.com/?q=hello")
    })

    it("falls back to the default engine when the stored template is unusable", () => {
        // A bad template must never navigate somewhere broken.
        expect(omniboxTarget("hello", "https://duckduckgo.com/")).toBe(
            "https://duckduckgo.com/?q=hello",
        )
        expect(omniboxTarget("hello", "garbage")).toBe("https://duckduckgo.com/?q=hello")
    })

    it("returns about:blank for empty input", () => {
        expect(omniboxTarget("")).toBe("about:blank")
        expect(omniboxTarget("   ")).toBe("about:blank")
    })
})

describe("fileUrlFromPath", () => {
    it("roots a POSIX path", () => {
        expect(fileUrlFromPath("/Users/romain/notes.txt")).toBe("file:///Users/romain/notes.txt")
    })

    it("turns a Windows drive into a rooted file URL", () => {
        expect(fileUrlFromPath("C:\\Users\\romain\\notes.txt")).toBe(
            "file:///C:/Users/romain/notes.txt",
        )
    })

    it("keeps a UNC host after file://", () => {
        expect(fileUrlFromPath("\\\\server\\share\\notes.txt")).toBe(
            "file://server/share/notes.txt",
        )
    })

    it("percent-encodes what a URL cannot carry literally", () => {
        expect(fileUrlFromPath("/tmp/a b/c#d?e=f.txt")).toBe("file:///tmp/a%20b/c%23d%3Fe=f.txt")
        expect(fileUrlFromPath("/tmp/é.pdf")).toBe("file:///tmp/%C3%A9.pdf")
    })
})

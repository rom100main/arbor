import { describe, expect, it } from "vite-plus/test"

import { normalizeSearchTemplate } from "../src/shared/settings"

describe("normalizeSearchTemplate", () => {
    it("fills in a missing scheme on a bare host", () => {
        expect(normalizeSearchTemplate("duckduckgo.com/?q=%s")).toBe("https://duckduckgo.com/?q=%s")
        expect(normalizeSearchTemplate("kagi.com/search?q=%s")).toBe("https://kagi.com/search?q=%s")
    })

    it("trims surrounding whitespace", () => {
        expect(normalizeSearchTemplate("  https://kagi.com/?q=%s  ")).toBe("https://kagi.com/?q=%s")
    })

    it("rejects a template with no %s", () => {
        expect(normalizeSearchTemplate("https://duckduckgo.com/")).toBeNull()
        expect(normalizeSearchTemplate("")).toBeNull()
        expect(normalizeSearchTemplate("   ")).toBeNull()
    })

    it("rejects a template that is not http(s)", () => {
        expect(normalizeSearchTemplate("ftp://example.com/?q=%s")).toBeNull()
        expect(normalizeSearchTemplate("javascript:alert(%s)")).toBeNull()
        // No scheme and not a bare host either.
        expect(normalizeSearchTemplate("not a url %s")).toBeNull()
    })

    it("returns null for a URL with an empty host instead of throwing", () => {
        expect(normalizeSearchTemplate("https:///?q=%s")).toBeNull()
    })

    it("is total for arbitrary strings", () => {
        for (const input of ["", "%s", ":///%s", "https://%s", "http:// %s", "\u0000%s"]) {
            expect(() => normalizeSearchTemplate(input)).not.toThrow()
        }
    })
})

import { describe, expect, it } from "vite-plus/test"

import { fileUrlFromPath } from "../src/shared/url"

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

import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test"

import { isBrowserUrl, urlsFromCommandLine } from "../src/main/windows/external-urls"

describe("isBrowserUrl", () => {
    it("rejects other schemes, hosts and garbage", () => {
        expect(isBrowserUrl("arbor://settings")).toBe(false)
        expect(isBrowserUrl("mailto:a@b.c")).toBe(false)
        expect(isBrowserUrl("https://")).toBe(false)
        expect(isBrowserUrl("not a url")).toBe(false)
        expect(isBrowserUrl("")).toBe(false)
    })
})

describe("urlsFromCommandLine", () => {
    it("keeps browser URLs in order and drops everything else", () => {
        expect(
            urlsFromCommandLine([
                "/no/such/arbor",
                "--flag",
                "https://example.com/a",
                "arbor://settings",
                "http://example.org",
            ]),
        ).toEqual(["https://example.com/a", "http://example.org"])
    })

    it("deduplicates repeated URLs and returns nothing for a plain launch", () => {
        expect(urlsFromCommandLine(["https://example.com", "https://example.com"])).toEqual([
            "https://example.com",
        ])
        expect(urlsFromCommandLine(["/usr/bin/arbor", "."])).toEqual([])
    })
})

describe("urlsFromCommandLine with documents", () => {
    let dir = ""
    let document = ""

    beforeEach(() => {
        dir = mkdtempSync(join(tmpdir(), "arbor-external-urls-"))
        document = join(dir, "notes.txt")
        writeFileSync(document, "hello")
    })

    afterEach(() => {
        rmSync(dir, { recursive: true, force: true })
    })

    it("turns a file the OS opened with Arbor into a file URL", () => {
        expect(urlsFromCommandLine(["--flag", document])).toEqual([`file://${encodeURI(document)}`])
    })

    it("keeps browser URLs and documents in order", () => {
        expect(urlsFromCommandLine([document, "https://example.com"])).toEqual([
            `file://${encodeURI(document)}`,
            "https://example.com",
        ])
    })

    it("ignores absolute paths that do not exist", () => {
        expect(urlsFromCommandLine(["/no/such/file.pdf"])).toEqual([])
    })
})

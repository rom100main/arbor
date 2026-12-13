import { describe, expect, it } from "vite-plus/test"

import { chromeUserAgent } from "../src/main/user-agent"

describe("chromeUserAgent", () => {
    it("strips Electron, reduces the Chromium version, and appends Arbor/<version>", () => {
        const raw =
            "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Arbor/1.1.0 Chrome/156.0.8078.114 Electron/45.6.0 Safari/537.36"
        expect(chromeUserAgent(raw, "Arbor", "1.1.0")).toBe(
            "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.0.0 Safari/537.36 Arbor/1.1.0",
        )
    })

    it("normalizes lowercase dev product names and custom app names case-insensitively", () => {
        const raw =
            "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) arbor/1.1.0 Chrome/156.0.8078.114 Electron/45.6.0 Safari/537.36"
        expect(chromeUserAgent(raw, "arbor", "1.1.0")).toBe(
            "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.0.0 Safari/537.36 Arbor/1.1.0",
        )

        const custom =
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Arbor Dev/1.1.0 Chrome/156.0.8078.114 Electron/45.6.0 Safari/537.36"
        expect(chromeUserAgent(custom, "Arbor Dev", "1.1.0")).toBe(
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.0.0 Safari/537.36 Arbor/1.1.0",
        )
    })

    it("is idempotent on an already normalized Arbor User-Agent", () => {
        const clean =
            "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.0.0 Safari/537.36 Arbor/1.1.0"
        expect(chromeUserAgent(clean, "Arbor", "1.1.0")).toBe(clean)
    })
})

import { describe, expect, it } from "vite-plus/test"

import { parseManifest, type ParsedManifest } from "../../src/main/extension/manifest"

const empty: ParsedManifest = {
    name: "",
    permissions: [],
    host_permissions: [],
    optional_permissions: [],
    optional_host_permissions: [],
    optionsPage: "",
    actionTitle: "",
    actionIcon: null,
    actionPopup: "",
    serviceWorker: "",
}

describe("parseManifest", () => {
    it("falls back on mistyped fields", () => {
        expect(parseManifest({ permissions: "tabs" })).toEqual(empty)
        expect(parseManifest({ permissions: ["tabs", 1] })).toEqual(empty)
        expect(parseManifest({ permissions: ["tabs"], host_permissions: 7 })).toEqual({
            ...empty,
            permissions: ["tabs"],
        })
    })
})

describe("service worker", () => {
    it("reads an MV3 background service worker", () => {
        const manifest = parseManifest({
            manifest_version: 3,
            background: { service_worker: "sw.js" },
        })
        expect(manifest.serviceWorker).toBe("sw.js")
    })

    it("ignores a service worker outside MV3", () => {
        expect(
            parseManifest({ manifest_version: 2, background: { service_worker: "sw.js" } })
                .serviceWorker,
        ).toBe("")
        expect(
            parseManifest({ manifest_version: 3, background: { scripts: [] } }).serviceWorker,
        ).toBe("")
    })
})

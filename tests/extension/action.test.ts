import path from "node:path"

import { describe, expect, it } from "vite-plus/test"

import { resolveIcon } from "../../src/main/extension/action"

const ROOT = path.resolve("/ext")

describe("resolveIcon", () => {
    it("strips leading slashes, which manifests write extension-relative", () => {
        // Proton Pass ships "/assets/protonpass-icon-32.png". Resolved without stripping,
        // path.resolve would escape the root and the icon would be dropped.
        expect(resolveIcon(ROOT, "/assets/icon-32.png")).toBe(path.join(ROOT, "assets/icon-32.png"))
    })

    it("refuses to read outside the extension root", () => {
        expect(resolveIcon(ROOT, "../../../etc/passwd")).toBeNull()
        expect(resolveIcon(ROOT, "assets/../../secret")).toBeNull()
    })
})

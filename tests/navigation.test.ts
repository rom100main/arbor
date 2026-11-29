import { describe, expect, it } from "vite-plus/test"

import { navAvailability, type ViewHandle } from "../src/main/windows/host"
import { fakeRenderer } from "./support/ipc"

const viewWithHistory = (activeIndex: number): ViewHandle => {
    const { renderer, navigationHistory } = fakeRenderer()
    // fakeRenderer's history has two entries; move the index to the requested position.
    navigationHistory.activeIndex = activeIndex
    return { tabId: "tab-test", sessionKey: { kind: "internal" }, webContents: renderer }
}

describe("navAvailability", () => {
    it("is neither way for a tab with no live page", () => {
        expect(navAvailability(undefined)).toEqual({ canGoBack: false, canGoForward: false })
    })

    it("reads back/forward off the live page's history", () => {
        // Index 1 of 2 entries: a previous entry, no next one.
        expect(navAvailability(viewWithHistory(1))).toEqual({
            canGoBack: true,
            canGoForward: false,
        })
        // Index 0: no previous entry, a next one.
        expect(navAvailability(viewWithHistory(0))).toEqual({
            canGoBack: false,
            canGoForward: true,
        })
    })
})

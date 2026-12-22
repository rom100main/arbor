import { describe, expect, it } from "vite-plus/test"

import {
    countDescendants,
    formatTabChildCount,
} from "../src/renderer/shell/sidebar/TabRow/child-counter"

describe("countDescendants", () => {
    it("counts all descendants across nested levels", () => {
        const counts = countDescendants([
            { id: "a", parentId: null },
            { id: "b", parentId: "a" },
            { id: "c", parentId: "a" },
            { id: "d", parentId: "b" },
            { id: "e", parentId: "d" },
            { id: "f", parentId: null },
        ])

        expect(counts.get("a")).toBe(4)
        expect(counts.get("b")).toBe(2)
        expect(counts.get("c")).toBe(0)
        expect(counts.get("d")).toBe(1)
        expect(counts.get("e")).toBe(0)
        expect(counts.get("f")).toBe(0)
    })

    it("handles an empty tree", () => {
        expect(countDescendants([]).size).toBe(0)
    })

    it("does not infinite-loop on cyclic links", () => {
        const counts = countDescendants([
            { id: "a", parentId: "b" },
            { id: "b", parentId: "a" },
        ])

        expect(counts.get("a")).toBe(1)
        expect(counts.get("b")).toBe(1)
    })
})

describe("formatTabChildCount", () => {
    it("hides the badge when count is zero or mode is off", () => {
        expect(formatTabChildCount(0, true, "collapsed")).toBeNull()
        expect(formatTabChildCount(0, false, "all")).toBeNull()
        expect(formatTabChildCount(3, true, "off")).toBeNull()
        expect(formatTabChildCount(3, false, "off")).toBeNull()
    })

    it("shows only on collapsed tabs in collapsed mode", () => {
        expect(formatTabChildCount(3, false, "collapsed")).toBeNull()
        expect(formatTabChildCount(3, true, "collapsed")).toBe("3")
    })

    it("shows on both expanded and collapsed tabs in all mode", () => {
        expect(formatTabChildCount(2, false, "all")).toBe("2")
        expect(formatTabChildCount(2, true, "all")).toBe("2")
    })

    it("caps counts above 99 at 99+", () => {
        expect(formatTabChildCount(99, true, "collapsed")).toBe("99")
        expect(formatTabChildCount(100, true, "collapsed")).toBe("99+")
        expect(formatTabChildCount(250, false, "all")).toBe("99+")
    })
})

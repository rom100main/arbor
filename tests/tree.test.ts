import { describe, expect, it } from "vite-plus/test"

import { closeEmptiesContainer, closeTab, reopenTab } from "../src/main/state/close-reopen"
import { createContainer, hibernateContainer, switchContainer } from "../src/main/state/containers"
import { keyboardMove, moveTab, moveToContainer } from "../src/main/state/moves"
import { initialState } from "../src/main/state/state"
import {
    createChildTab,
    createTab,
    hibernateInactiveTabs,
    hibernateTab,
    selectTab,
    setCollapsed,
} from "../src/main/state/tabs"
import { InvalidMove, LastTab } from "../src/shared/errors"
import { displayTabs } from "../src/shared/tree-display"
import { err, newChild, newContainer, newTab, nextTabId, ok } from "./support/domain"

const containerIdOf = (state: { containers: { id: string }[] }, index = 0): string =>
    state.containers[index].id

const tabIds = (state: { tabs: Map<string, unknown> }): string[] => [...state.tabs.keys()]

describe("containers", () => {
    it("creates a container with an empty tab on top", () => {
        const state = ok(createContainer(initialState(), newContainer()))
        expect(state.containers).toHaveLength(1)
        expect(state.containers[0].name).toBe("Container 1")
        expect(state.tabs.size).toBe(1)
        expect(state.activeContainerId).toBe(containerIdOf(state))
    })

    it("refuses to close the last tab of the last container", () => {
        const state = ok(createContainer(initialState(), newContainer()))
        const tabId = state.containers[0].activeTabId!
        expect(err(closeTab(state, tabId, 0))).toBeInstanceOf(LastTab)
    })

    it("refuses to close a collapsed root holding every remaining tab", () => {
        let state = ok(createContainer(initialState(), newContainer()))
        const a = state.containers[0].activeTabId!
        state = ok(createChildTab(state, a, newChild()))
        const b = state.containers[0].activeTabId!
        state = ok(createChildTab(state, b, newChild()))
        state = ok(setCollapsed(state, a, true))
        expect(err(closeTab(state, a, 0))).toBeInstanceOf(LastTab)
    })

    it("deletes a container when its last tab closes and switches to a neighbor", () => {
        let state = ok(createContainer(initialState(), newContainer()))
        state = ok(createContainer(state, newContainer()))
        const second = state.containers[1].id
        state = ok(switchContainer(state, state.containers[0].id, 0))
        state = ok(closeTab(state, state.containers[0].activeTabId!, 0))
        expect(state.containers.map((c) => c.id)).toEqual([second])
        expect(state.activeContainerId).toBe(second)
    })
})

describe("closeEmptiesContainer", () => {
    it("is false for the last tab of the last container and for unknown tabs", () => {
        const state = ok(createContainer(initialState(), newContainer()))
        expect(closeEmptiesContainer(state, state.containers[0].activeTabId!)).toBe(false)
        expect(closeEmptiesContainer(state, "tab-missing")).toBe(false)
    })

    it("is false when an expanded close only promotes children", () => {
        let state = ok(createContainer(initialState(), newContainer()))
        const root = state.containers[0].activeTabId!
        state = ok(createChildTab(state, root, newChild()))
        state = ok(createContainer(state, newContainer()))
        // Expanded root: closing it promotes the child, the container survives.
        expect(closeEmptiesContainer(state, root)).toBe(false)
        // Collapsed root: closing it removes the whole subtree, emptying the container.
        state = ok(setCollapsed(state, root, true))
        expect(closeEmptiesContainer(state, root)).toBe(true)
    })
})

describe("tab placement", () => {
    it("inserts manual tabs as sibling right after the active tab", () => {
        let state = ok(createContainer(initialState(), newContainer()))
        const first = state.containers[0].activeTabId!
        state = ok(createTab(state, newTab()))
        const second = state.containers[0].activeTabId!
        expect(tabIds(state)).toHaveLength(2)
        const firstTab = state.tabs.get(first)!
        const secondTab = state.tabs.get(second)!
        expect(secondTab.parentId).toBe(firstTab.parentId)
        expect(secondTab.order).toBe(firstTab.order + 1)
    })

    it("creates link tabs as last child of their parent and selects them", () => {
        let state = ok(createContainer(initialState(), newContainer()))
        const parent = state.containers[0].activeTabId!
        const first = nextTabId()
        state = ok(createChildTab(state, parent, newChild({ id: first })))
        expect(first).toBe(state.containers[0].activeTabId)
        expect(state.tabs.get(first)!.parentId).toBe(parent)
        expect(state.tabs.get(first)!.order).toBe(0)
        const second = nextTabId()
        state = ok(createChildTab(state, parent, newChild({ id: second })))
        expect(state.tabs.get(second)!.order).toBe(1)
    })

    it("createChildTab activates the child and its container", () => {
        let state = ok(createContainer(initialState(), newContainer()))
        state = ok(createContainer(state, newContainer()))
        const firstId = state.containers[0].id
        const secondId = state.containers[1].id
        state = ok(switchContainer(state, firstId, 0))
        // Create a child under a tab in the inactive second container.
        const secondTab = state.containers[1].activeTabId!
        const child = nextTabId()
        state = ok(createChildTab(state, secondTab, newChild({ id: child })))
        expect(child).toBe(state.containers.find((c) => c.id === secondId)!.activeTabId)
        expect(state.activeContainerId).toBe(secondId)
    })

    it("background child creation does not steal focus", () => {
        let state = ok(createContainer(initialState(), newContainer()))
        const parent = state.containers[0].activeTabId!
        const before = state.containers[0].activeTabId!
        const child = nextTabId()
        state = ok(createChildTab(state, parent, newChild({ id: child, background: true })))
        expect(state.tabs.has(child)).toBe(true)
        expect(state.containers[0].activeTabId).toBe(before)
    })
})

describe("close semantics", () => {
    const buildTree = () => {
        let state = ok(createContainer(initialState(), newContainer()))
        const a = state.containers[0].activeTabId!
        const b = nextTabId()
        state = ok(createChildTab(state, a, newChild({ id: b })))
        const c = nextTabId()
        state = ok(createChildTab(state, a, newChild({ id: c })))
        const d = nextTabId()
        state = ok(createChildTab(state, b, newChild({ id: d })))
        return { state, a, b, c, d }
    }

    it("closing a collapsed tab removes its whole subtree", () => {
        const built = buildTree()
        let { state } = built
        const { a, b, d } = built
        state = ok(setCollapsed(state, b, true))
        state = ok(closeTab(state, b, 0))
        expect(state.tabs.has(b)).toBe(false)
        expect(state.tabs.has(d)).toBe(false)
        expect(state.tabs.has(a)).toBe(true)
    })

    it("closing an expanded tab promotes direct children into its position", () => {
        const built = buildTree()
        let { state } = built
        const { a, b, c, d } = built
        state = ok(closeTab(state, b, 0))
        expect(state.tabs.has(b)).toBe(false)
        const promoted = state.tabs.get(d)!
        expect(promoted.parentId).toBe(a)
        const aChildren = [...state.tabs.values()]
            .filter((t) => t.parentId === a)
            .sort((x, y) => x.order - y.order)
        expect(aChildren.map((t) => t.id)).toEqual([d, c])
    })

    it("closing an expanded tab preserves grandchildren under their parent", () => {
        // A → B → C: closing A should make B a root and keep C under B.
        let state = ok(createContainer(initialState(), newContainer()))
        const a = state.containers[0].activeTabId!
        const b = nextTabId()
        state = ok(createChildTab(state, a, newChild({ id: b })))
        const c = nextTabId()
        state = ok(createChildTab(state, b, newChild({ id: c })))
        state = ok(closeTab(state, a, 0))
        expect(state.tabs.has(a)).toBe(false)
        expect(state.tabs.get(b)!.parentId).toBeNull()
        expect(state.tabs.get(c)!.parentId).toBe(b)
    })

    it("reopen restores a closed subtree at its original position", () => {
        const built = buildTree()
        let { state } = built
        const { a, b, c, d } = built
        state = ok(closeTab(state, b, 0))
        state = ok(reopenTab(state, 0))
        expect(state.tabs.has(b)).toBe(true)
        const reopened = state.tabs.get(b)!
        expect(reopened.parentId).toBe(a)
        const aChildren = [...state.tabs.values()]
            .filter((t) => t.parentId === a)
            .sort((x, y) => x.order - y.order)
            .map((t) => t.id)
        expect(aChildren).toEqual([b, c])
        expect(state.tabs.get(d)!.parentId).toBe(b)
        expect(state.containers[0].activeTabId).toBe(b)
    })

    it("reopen resurrects an auto-deleted container", () => {
        let state = ok(createContainer(initialState(), newContainer()))
        state = ok(createContainer(state, newContainer()))
        const firstTab = state.containers[0].activeTabId!
        state = ok(closeTab(state, firstTab, 0))
        expect(state.containers).toHaveLength(1)
        state = ok(reopenTab(state, 0))
        expect(state.containers).toHaveLength(2)
        expect(state.tabs.has(firstTab)).toBe(true)
        expect(state.activeContainerId).toBe(state.tabs.get(firstTab)!.containerId)
    })

    it("reopen falls back to a root when the original parent moved away", () => {
        let state = ok(createContainer(initialState(), newContainer()))
        const a = state.containers[0].activeTabId!
        // Add a sibling so the container survives the parent's departure.
        state = ok(createTab(state, newTab()))
        const child = nextTabId()
        state = ok(createChildTab(state, a, newChild({ id: child })))
        state = ok(closeTab(state, child, 0))
        // Move parent a to another container (original container survives).
        state = ok(createContainer(state, newContainer()))
        const target = state.containers[1].id
        state = ok(moveToContainer(state, a, target))
        state = ok(reopenTab(state, 0))
        // The reopened child becomes a root in its original container (parent moved away).
        expect(state.tabs.get(child)!.parentId).toBeNull()
        expect(state.tabs.get(child)!.containerId).toBe(state.containers[0].id)
    })

    it("reopen falls back to a valid container when the original is gone", () => {
        let state = ok(createContainer(initialState(), newContainer()))
        const a = state.containers[0].activeTabId!
        const child = nextTabId()
        state = ok(createChildTab(state, a, newChild({ id: child })))
        state = ok(closeTab(state, child, 0))
        // Move the only tab out so the original container auto-deletes.
        state = ok(createContainer(state, newContainer()))
        const target = state.containers[1].id
        state = ok(moveToContainer(state, a, target))
        expect(state.containers).toHaveLength(1)
        state = ok(reopenTab(state, 0))
        expect(state.tabs.has(child)).toBe(true)
        // Restored into the surviving container (the original is gone).
        expect(state.tabs.get(child)!.containerId).toBe(target)
    })

    it("activates a sibling after closing the active tab", () => {
        let state = ok(createContainer(initialState(), newContainer()))
        state = ok(createTab(state, newTab()))
        const second = state.containers[0].activeTabId!
        state = ok(closeTab(state, second, 0))
        expect(state.containers[0].activeTabId).not.toBeNull()
        expect(state.tabs.has(state.containers[0].activeTabId!)).toBe(true)
    })

    it("closing the active tab wakes a hibernated fallback so it loads now", () => {
        let state = ok(createContainer(initialState(), newContainer()))
        const a = state.containers[0].activeTabId!
        state = ok(createTab(state, newTab()))
        const b = state.containers[0].activeTabId!
        state = ok(hibernateTab(state, b))
        expect(state.tabs.get(b)!.hibernated).toBe(true)
        expect(state.containers[0].activeTabId).toBe(a)
        state = ok(closeTab(state, a, 0))
        expect(state.containers[0].activeTabId).toBe(b)
        expect(state.tabs.get(b)!.hibernated).toBe(false)
    })

    it("closing an expanded tab wakes a hibernated promoted child", () => {
        let state = ok(createContainer(initialState(), newContainer()))
        const a = state.containers[0].activeTabId!
        const b = nextTabId()
        state = ok(createChildTab(state, a, newChild({ id: b, background: true })))
        state = ok(hibernateTab(state, b))
        expect(state.tabs.get(b)!.hibernated).toBe(true)
        state = ok(selectTab(state, a, 0))
        state = ok(closeTab(state, a, 0))
        expect(state.containers[0].activeTabId).toBe(b)
        expect(state.tabs.get(b)!.hibernated).toBe(false)
    })

    it("closing the active tab prefers a loaded tab over a hibernated next tab", () => {
        let state = ok(createContainer(initialState(), newContainer()))
        const a = state.containers[0].activeTabId!
        state = ok(createTab(state, newTab()))
        const b = state.containers[0].activeTabId!
        state = ok(createTab(state, newTab()))
        const c = state.containers[0].activeTabId!
        state = ok(selectTab(state, a, 0))
        state = ok(hibernateTab(state, b))
        expect(state.tabs.get(b)!.hibernated).toBe(true)
        expect(state.tabs.get(c)!.hibernated).toBe(false)
        state = ok(closeTab(state, a, 0))
        // Like hibernating: the open tab wins, the hibernated one stays unloaded.
        expect(state.containers[0].activeTabId).toBe(c)
        expect(state.tabs.get(b)!.hibernated).toBe(true)
    })

    it("closing the active tab loads the next tab when no remaining tab is open", () => {
        let state = ok(createContainer(initialState(), newContainer()))
        const a = state.containers[0].activeTabId!
        state = ok(createTab(state, newTab()))
        const b = state.containers[0].activeTabId!
        state = ok(createTab(state, newTab()))
        const c = state.containers[0].activeTabId!
        state = ok(selectTab(state, a, 0))
        state = ok(hibernateTab(state, b))
        state = ok(hibernateTab(state, c))
        state = ok(closeTab(state, a, 0))
        // No open tab remains: the first in display order loads now.
        expect(state.containers[0].activeTabId).toBe(b)
        expect(state.tabs.get(b)!.hibernated).toBe(false)
        expect(state.tabs.get(c)!.hibernated).toBe(true)
    })
})

describe("ancestor of the active tab", () => {
    // Root A with a sibling root S, A → B (active) → C.
    const build = () => {
        let state = ok(createContainer(initialState(), newContainer()))
        const a = state.containers[0].activeTabId!
        state = ok(createTab(state, newTab()))
        const s = state.containers[0].activeTabId!
        state = ok(selectTab(state, a, 0))
        const b = nextTabId()
        state = ok(createChildTab(state, a, newChild({ id: b })))
        const c = nextTabId()
        state = ok(createChildTab(state, b, newChild({ id: c })))
        return { state, a, b, c, s }
    }

    it("collapsing an ancestor of the active tab keeps it active and hides its row", () => {
        const { state, a, b, c, s } = build()
        const containerId = state.containers[0].id
        expect(state.containers[0].activeTabId).toBe(c)
        const collapsed = ok(setCollapsed(state, a, true))
        expect(collapsed.containers[0].activeTabId).toBe(c)
        expect(collapsed.tabs.get(a)!.collapsed).toBe(true)
        // The active subtree is pruned, the sibling root stays visible.
        expect(displayTabs([...collapsed.tabs.values()], containerId).map((t) => t.id)).toEqual([
            a,
            s,
        ])
        expect(
            displayTabs([...collapsed.tabs.values()], containerId).map((t) => t.id),
        ).not.toContain(b)
        expect(
            displayTabs([...collapsed.tabs.values()], containerId).map((t) => t.id),
        ).not.toContain(c)
    })

    it("closing a collapsed ancestor removes the active subtree and activates a fallback", () => {
        const { state, a, b, c, s } = build()
        let collapsed = ok(setCollapsed(state, a, true))
        collapsed = ok(closeTab(collapsed, a, 0))
        expect(collapsed.tabs.has(a)).toBe(false)
        expect(collapsed.tabs.has(b)).toBe(false)
        expect(collapsed.tabs.has(c)).toBe(false)
        expect(collapsed.tabs.has(s)).toBe(true)
        expect(collapsed.containers[0].activeTabId).toBe(s)
    })

    it("closing an expanded ancestor promotes the active child instead of closing it", () => {
        let state = ok(createContainer(initialState(), newContainer()))
        const a = state.containers[0].activeTabId!
        const b = nextTabId()
        state = ok(createChildTab(state, a, newChild({ id: b })))
        expect(state.containers[0].activeTabId).toBe(b)
        const closed = ok(closeTab(state, a, 0))
        expect(closed.tabs.has(a)).toBe(false)
        expect(closed.tabs.get(b)!.parentId).toBeNull()
        expect(closed.containers[0].activeTabId).toBe(b)
    })

    it("a collapsed ancestor holding the active tab asks before emptying its container", () => {
        const { state, a, s } = build()
        let withSecond = ok(createContainer(state, newContainer()))
        // Close the sibling root, leaving the A subtree alone in its container.
        withSecond = ok(closeTab(withSecond, s, 0))
        withSecond = ok(setCollapsed(withSecond, a, true))
        expect(closeEmptiesContainer(withSecond, a)).toBe(true)
    })
})

describe("moves", () => {
    it("moves tabs by keyboard among siblings and in and out of subtrees", () => {
        let state = ok(createContainer(initialState(), newContainer()))
        const a = state.containers[0].activeTabId!
        state = ok(createTab(state, newTab()))
        const b = state.containers[0].activeTabId!
        state = ok(createChildTab(state, b, newChild()))
        const child = state.containers[0].activeTabId!
        expect(keyboardMove(state, a, "up")).toBeNull()
        expect(keyboardMove(state, b, "down")).toBeNull()
        state = ok(moveTab(state, keyboardMove(state, b, "up")!))
        expect(state.tabs.get(b)!.order).toBe(0)
        expect(state.tabs.get(a)!.order).toBe(1)
        state = ok(moveTab(state, keyboardMove(state, b, "down")!))
        state = ok(moveTab(state, keyboardMove(state, b, "right")!))
        expect(state.tabs.get(b)!.parentId).toBe(a)
        expect(state.tabs.get(child)!.parentId).toBe(b)
        state = ok(moveTab(state, keyboardMove(state, b, "left")!))
        expect(state.tabs.get(b)).toMatchObject({ parentId: null, order: 1 })
        expect(keyboardMove(state, b, "left")).toBeNull()
        expect(keyboardMove(state, a, "right")).toBeNull()
    })

    it("reorders tabs between parents", () => {
        let state = ok(createContainer(initialState(), newContainer()))
        const a = state.containers[0].activeTabId!
        state = ok(createTab(state, newTab()))
        const b = state.containers[0].activeTabId!
        state = ok(createChildTab(state, b, newChild()))
        const c = state.containers[0].activeTabId!
        state = ok(moveTab(state, { tabId: c, parentId: a, index: 0 }))
        expect(state.tabs.get(c)!.parentId).toBe(a)
        expect(state.tabs.get(c)!.order).toBe(0)
    })

    it("refuses to move a tab into its own subtree", () => {
        let state = ok(createContainer(initialState(), newContainer()))
        const a = state.containers[0].activeTabId!
        state = ok(createChildTab(state, a, newChild()))
        const child = state.containers[0].activeTabId!
        state = ok(createChildTab(state, child, newChild()))
        const grandchild = state.containers[0].activeTabId!
        expect(err(moveTab(state, { tabId: a, parentId: grandchild, index: 0 }))).toBeInstanceOf(
            InvalidMove,
        )
    })

    it("moves a tab and its subtree to another container as roots", () => {
        let state = ok(createContainer(initialState(), newContainer()))
        const a = state.containers[0].activeTabId!
        state = ok(createChildTab(state, a, newChild()))
        const child = state.containers[0].activeTabId!
        state = ok(createContainer(state, newContainer()))
        const target = state.containers[1].id
        state = ok(moveToContainer(state, a, target))
        expect(state.tabs.get(a)!.containerId).toBe(target)
        expect(state.tabs.get(a)!.parentId).toBeNull()
        expect(state.tabs.get(child)!.containerId).toBe(target)
        expect(state.tabs.get(child)!.parentId).toBe(a)
        expect(state.containers).toHaveLength(1)
        expect(state.activeContainerId).toBe(target)
    })

    it("repairs the source container active pointer on cross-container move", () => {
        let state = ok(createContainer(initialState(), newContainer()))
        state = ok(createTab(state, newTab()))
        const movable = state.containers[0].activeTabId!
        state = ok(createContainer(state, newContainer()))
        const target = state.containers[1].id
        state = ok(moveToContainer(state, movable, target))
        // Source container survives with the first tab; its activeTabId must not reference the moved tab.
        const source = state.containers.find((c) => c.id !== target)!
        expect(source.activeTabId).not.toBe(movable)
        expect(source.activeTabId).not.toBeNull()
        expect(state.tabs.get(source.activeTabId!)!.containerId).toBe(source.id)
    })
})

describe("hibernate", () => {
    const buildTree = () => {
        let state = ok(createContainer(initialState(), newContainer()))
        const a = state.containers[0].activeTabId!
        const b = nextTabId()
        state = ok(createChildTab(state, a, newChild({ id: b })))
        const c = nextTabId()
        state = ok(createChildTab(state, a, newChild({ id: c })))
        const d = nextTabId()
        state = ok(createChildTab(state, b, newChild({ id: d })))
        return { state, a, b, c, d }
    }

    it("hibernating a tab takes its whole subtree", () => {
        const { state, a, b, c, d } = buildTree()
        const hibernated = ok(hibernateTab(state, b))
        expect(hibernated.tabs.get(b)!.hibernated).toBe(true)
        expect(hibernated.tabs.get(d)!.hibernated).toBe(true)
        expect(hibernated.tabs.get(a)!.hibernated).toBe(false)
        expect(hibernated.tabs.get(c)!.hibernated).toBe(false)
    })

    it("automatically hibernates only stale inactive tabs, even within an active branch", () => {
        let state = ok(createContainer(initialState(), newContainer({ now: 0 })))
        const parent = state.containers[0].activeTabId!
        const child = nextTabId()
        state = ok(createChildTab(state, parent, newChild({ id: child, now: 0 })))
        const recent = nextTabId()
        state = ok(
            createChildTab(state, parent, newChild({ id: recent, now: 100, background: true })),
        )
        state = ok(createContainer(state, newContainer({ now: 0 })))
        const otherContainerTab = state.containers[1].activeTabId!
        state = ok(selectTab(state, child, 0))

        const result = hibernateInactiveTabs(state, 1000, 1000, new Set())
        expect(result.tabs.get(parent)!.hibernated).toBe(true)
        expect(result.tabs.get(child)!.hibernated).toBe(false)
        expect(result.tabs.get(recent)!.hibernated).toBe(false)
        expect(result.tabs.get(otherContainerTab)!.hibernated).toBe(true)
        expect(result.containers[0].activeTabId).toBe(child)
        expect(hibernateInactiveTabs(result, 1000, 1000, new Set())).toBe(result)
    })

    it("hibernating the active tab activates the first loaded tab", () => {
        const built = buildTree()
        const selected = ok(selectTab(built.state, built.a, 0))
        const hibernated = ok(hibernateTab(selected, built.a))
        // a's whole subtree (b, c, d) hibernates, leaving no loaded fallback.
        expect(hibernated.containers[0].activeTabId).toBe(built.a)
    })

    it("hibernating the active tab with a loaded sibling picks that sibling", () => {
        let state = ok(createContainer(initialState(), newContainer()))
        const a = state.containers[0].activeTabId!
        state = ok(createTab(state, newTab()))
        const b = state.containers[0].activeTabId!
        state = ok(selectTab(state, a, 0))
        const hibernated = ok(hibernateTab(state, a))
        expect(hibernated.tabs.get(a)!.hibernated).toBe(true)
        expect(hibernated.containers[0].activeTabId).toBe(b)
    })

    it("hibernating the active tab wakes the first remaining tab when none is loaded", () => {
        let state = ok(createContainer(initialState(), newContainer()))
        const a = state.containers[0].activeTabId!
        state = ok(createTab(state, newTab()))
        const b = state.containers[0].activeTabId!
        state = ok(selectTab(state, a, 0))
        state = ok(hibernateTab(state, b))
        expect(state.tabs.get(b)!.hibernated).toBe(true)
        expect(state.containers[0].activeTabId).toBe(a)
        const hibernated = ok(hibernateTab(state, a))
        expect(hibernated.tabs.get(a)!.hibernated).toBe(true)
        expect(hibernated.containers[0].activeTabId).toBe(b)
        expect(hibernated.tabs.get(b)!.hibernated).toBe(false)
    })

    it("hibernating a container hibernates every tab in it", () => {
        const { state } = buildTree()
        const withSecond = ok(createContainer(state, newContainer()))
        const other = withSecond.containers[1].id
        const hibernated = ok(hibernateContainer(withSecond, withSecond.containers[0].id))
        for (const tab of hibernated.tabs.values()) {
            if (tab.containerId === other) expect(tab.hibernated).toBe(false)
            else expect(tab.hibernated).toBe(true)
        }
        // Re-hibernating an already hibernated container is a no-op.
        expect(ok(hibernateContainer(hibernated, withSecond.containers[0].id))).toBe(hibernated)
    })

    it("a background child tab starts loaded without changing the active tab", () => {
        let state = ok(createContainer(initialState(), newContainer()))
        const parent = state.containers[0].activeTabId!
        const child = nextTabId()
        state = ok(createChildTab(state, parent, newChild({ id: child, background: true })))
        expect(state.tabs.get(child)!.hibernated).toBe(false)
        expect(state.containers[0].activeTabId).toBe(parent)
    })
})

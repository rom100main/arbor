import { createSignal } from "solid-js"

export interface TreeNode<Id> {
    readonly id: Id
    readonly depth: number
    readonly parentId?: Id | null
    readonly hasChildren?: boolean
    readonly collapsed?: boolean
}

export type TreeAction<Id> =
    | { readonly kind: "focus"; readonly id: Id | null }
    | { readonly kind: "toggle"; readonly id: Id; readonly collapsed: boolean }
    | { readonly kind: "activate"; readonly id: Id }

/** Focus and keyboard handling shared by trees, including flat trees. */
export const createTree = <Id>(options: {
    readonly rows: () => readonly TreeNode<Id>[]
    readonly onToggle?: (id: Id, collapsed: boolean) => void
    readonly onActivate: (id: Id, event: KeyboardEvent) => void
    readonly onKeyboardFocus?: () => void
    readonly flat?: boolean
    readonly virtual?: boolean
}) => {
    const [focused, setFocused] = createSignal<Id | null>(null)
    const [keyboard, setKeyboard] = createSignal(false)
    const elements = new Map<Id, HTMLElement>()
    const register = (id: Id, element: HTMLElement | undefined): void => {
        if (element) elements.set(id, element)
        else elements.delete(id)
    }
    const focus = (id: Id | null): void => {
        if (id === null) return
        if (options.virtual) {
            if (!options.rows().some((row) => row.id === id)) return
            setKeyboard(true)
            setFocused(() => id)
            return
        }
        const element = elements.get(id)
        if (!element) return
        options.onKeyboardFocus?.()
        setKeyboard(true)
        setFocused(() => id)
        element.focus({ preventScroll: true })
        element.scrollIntoView({ block: "nearest" })
    }
    const keyDown = (event: KeyboardEvent, recover = false): boolean => {
        if (
            event.defaultPrevented ||
            event.altKey ||
            event.ctrlKey ||
            event.metaKey ||
            event.shiftKey
        )
            return false
        if (
            event.target instanceof HTMLElement &&
            !recover &&
            !event.target.hasAttribute("data-tree-row") &&
            event.target.closest("button, input, select, textarea, a")
        )
            return false
        const id = focused()
        if (id === null) return false
        const action = treeNavigation(options.rows(), id, event.key, { flat: options.flat })
        if (!action) return false
        event.preventDefault()
        setKeyboard(true)
        if (action.kind === "focus") focus(action.id)
        else if (action.kind === "toggle") options.onToggle?.(action.id, action.collapsed)
        else options.onActivate(action.id, event)
        return true
    }
    const recover = (event: KeyboardEvent, fallback: Id | null): void => {
        if (
            event.defaultPrevented ||
            event.altKey ||
            event.ctrlKey ||
            event.metaKey ||
            event.shiftKey ||
            !["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)
        )
            return
        if (
            event.target instanceof HTMLElement &&
            event.target.closest('input, textarea, select, [contenteditable="true"]')
        )
            return
        const hadFocus = focused() !== null
        focus(fallback)
        if (hadFocus) keyDown(event, true)
        else if (focused() !== null) event.preventDefault()
    }
    return {
        focused,
        keyboard,
        reset: () => {
            setFocused(null)
            setKeyboard(false)
        },
        recover,
        pointer: (id: Id) => {
            setKeyboard(false)
            setFocused(() => id)
        },
        move: (delta: number, wrap = false) => {
            const rows = options.rows()
            if (!rows.length) return
            const current = rows.findIndex((row) => row.id === focused())
            focus(
                rows[current < 0 ? 0 : moveTreeIndex(current, delta, rows.length, wrap)]?.id ??
                    null,
            )
        },
        onMouseMove: (event: MouseEvent) => {
            if (event.movementX || event.movementY) setKeyboard(false)
        },
        setFocused,
        focus,
        register,
        element: (id: Id) => elements.get(id),
        prune: (visible: ReadonlySet<Id>) => {
            for (const id of elements.keys()) if (!visible.has(id)) elements.delete(id)
        },
        keyDown,
    }
}

/** Walk parent links from a node toward the root. */
export const treeAncestors = <Id>(
    nodes: readonly { readonly id: Id; readonly parentId: Id | null }[],
    id: Id,
): Id[] => {
    const byId = new Map(nodes.map((node) => [node.id, node]))
    const ancestors: Id[] = []
    let node = byId.get(id)
    while (node?.parentId != null) {
        node = byId.get(node.parentId)
        if (node) ancestors.push(node.id)
    }
    return ancestors
}

/** Step through visible rows, a flat list can opt into wrapping. */
export const moveTreeIndex = (
    current: number,
    delta: number,
    count: number,
    wrap = false,
): number => {
    if (count <= 0) return 0
    return wrap
        ? (((current + delta) % count) + count) % count
        : Math.max(0, Math.min(count - 1, current + delta))
}

/** Interpret the same keyboard navigation for hierarchical and flat trees. */
export const treeNavigation = <Id>(
    rows: readonly TreeNode<Id>[],
    focused: Id,
    key: string,
    options: { readonly flat?: boolean } = {},
): TreeAction<Id> | null => {
    const index = rows.findIndex((row) => row.id === focused)
    if (index < 0) return null
    const row = rows[index]
    if (key === "ArrowDown" || key === "ArrowUp")
        return {
            kind: "focus",
            id: rows[moveTreeIndex(index, key === "ArrowDown" ? 1 : -1, rows.length)]?.id ?? null,
        }
    if (key === "Home" || key === "End")
        return { kind: "focus", id: rows[key === "Home" ? 0 : rows.length - 1]?.id ?? null }
    if (key === "Enter" || (options.flat && key === " ")) return { kind: "activate", id: row.id }
    if (options.flat) return null
    if (key === " ")
        return row.hasChildren ? { kind: "toggle", id: row.id, collapsed: !row.collapsed } : null
    if (key === "ArrowRight" && row.hasChildren) {
        if (row.collapsed) return { kind: "toggle", id: row.id, collapsed: false }
        const child = rows[index + 1]
        return { kind: "focus", id: child?.depth === row.depth + 1 ? child.id : null }
    }
    if (key === "ArrowLeft") {
        if (row.hasChildren && !row.collapsed)
            return { kind: "toggle", id: row.id, collapsed: true }
        return {
            kind: "focus",
            id: rows.find((candidate) => candidate.id === row.parentId)?.id ?? null,
        }
    }
    return null
}

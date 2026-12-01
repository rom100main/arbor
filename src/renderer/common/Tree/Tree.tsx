import type { JSX } from "@solidjs/web"
import { For, Show, createEffect, createMemo, createSignal, onCleanup } from "solid-js"

import { isDescendantOfNodes, siblingIndexNodes, type DropPosition } from "../dnd"
import { createTreeDrag, type TreeDragOptions } from "./tree-drag"
import { createTree, treeAncestors } from "./tree-navigation"
import { TreeRow } from "./TreeRow"

type Node<Id extends string> = {
    readonly id: Id
    readonly parentId: Id | null
    readonly order: number
}
type Visible<T> = { readonly node: T; readonly depth: number; readonly hasChildren: boolean }

/** A hierarchical tree; flat and draggable are independent options. */
export function Tree<T extends Node<Id>, Id extends string>(props: {
    nodes: readonly T[]
    selectedId?: Id | null
    collapsed?: ReadonlySet<Id>
    flat?: boolean
    focusRequest?: number
    inert?: boolean
    dragOptions?: TreeDragOptions<Id>
    onKeyDown?: (event: KeyboardEvent, focused: Id | null) => void
    onKeyboardFocus?: () => void
    draggable?: boolean | ((node: T) => boolean)
    recoverFocus?: boolean
    virtual?: boolean
    onReady?: (tree: ReturnType<typeof createTree<Id>> & { focusSelected: () => void }) => void
    canNest?: (node: T) => boolean
    sort?: (a: T, b: T) => number
    rowClass?: (node: T) => Record<string, boolean>
    rowStyle?: (node: T) => JSX.CSSProperties
    onRowAuxClick?: (node: T, event: MouseEvent) => void
    onRowContextMenu?: (node: T, event: MouseEvent) => void
    leading?: (node: T, collapsed: boolean) => JSX.Element
    children: (node: T) => JSX.Element
    onSelect?: (id: Id) => void
    onToggle?: (id: Id) => void
    onOpen: (node: T, event: MouseEvent | KeyboardEvent) => void
    onMove?: (id: Id, parentId: Id | null, index: number) => void
    empty?: JSX.Element
}) {
    const [internalCollapsed, setInternalCollapsed] = createSignal<ReadonlySet<Id>>(new Set())
    const collapsed = () => props.collapsed ?? internalCollapsed()
    const toggle = (id: Id) => {
        if (props.onToggle) return props.onToggle(id)
        setInternalCollapsed((current) => {
            const next = new Set(current)
            if (next.has(id)) next.delete(id)
            else next.add(id)
            return next
        })
    }
    createEffect(
        () => [props.nodes, props.selectedId] as const,
        ([nodes, id]) => {
            if (!id || props.collapsed) return
            const byId = new Map(nodes.map((node) => [node.id, node]))
            setInternalCollapsed((current) => {
                const next = new Set(current)
                let node = byId.get(id)
                while (node?.parentId) {
                    next.delete(node.parentId)
                    node = byId.get(node.parentId)
                }
                return next
            })
        },
    )
    const [dragged, setDragged] = createSignal<Id | null>(null)
    const [drop, setDrop] = createSignal<{ id: Id; position: DropPosition } | null>(null)
    const visible = createMemo(() => {
        const byParent = new Map<Id | null, T[]>()
        for (const node of props.nodes) {
            const parent = props.flat ? null : node.parentId
            const siblings = byParent.get(parent) ?? []
            siblings.push(node)
            byParent.set(parent, siblings)
        }
        for (const siblings of byParent.values())
            siblings.sort(props.sort ?? ((a, b) => a.order - b.order))
        const out: Visible<T>[] = []
        const walk = (parent: Id | null, depth: number): void => {
            for (const node of byParent.get(parent) ?? []) {
                out.push({ node, depth, hasChildren: (byParent.get(node.id)?.length ?? 0) > 0 })
                if (!props.flat && !collapsed().has(node.id)) walk(node.id, depth + 1)
            }
        }
        walk(null, 0)
        return out
    })
    const byId = createMemo(() => new Map(visible().map((row) => [row.node.id, row])))
    const tree = createTree<Id>({
        flat: props.flat,
        virtual: props.virtual,
        onKeyboardFocus: props.onKeyboardFocus,
        rows: () =>
            visible().map(({ node, depth, hasChildren }) => ({
                id: node.id,
                parentId: node.parentId,
                depth,
                hasChildren,
                collapsed: collapsed().has(node.id),
            })),
        onToggle: toggle,
        onActivate: (id, event) => {
            const node = byId().get(id)?.node
            if (!node) return
            props.onSelect?.(id)
            if (props.onSelect && props.canNest?.(node)) toggle(id)
            else props.onOpen(node, event)
        },
    })
    const preferred = () =>
        visible().find((row) => row.node.id === tree.focused())?.node.id ??
        visible().find((row) => row.node.id === props.selectedId)?.node.id ??
        visible().at(props.focusRequest ?? 0)?.node.id ??
        null
    const [pendingFocus, setPendingFocus] = createSignal<Id | null>(null)
    const focusSelected = () => {
        const id = props.selectedId
        if (!id) return
        if (byId().has(id)) return tree.focus(id)
        const ancestors = treeAncestors(props.nodes, id).filter((ancestor) =>
            collapsed().has(ancestor),
        )
        if (!ancestors.length) return
        setPendingFocus(() => id)
        for (const ancestor of ancestors) toggle(ancestor)
    }
    props.onReady?.({ ...tree, focusSelected })
    createEffect(
        () => [visible(), pendingFocus()] as const,
        ([rows, pending]) => {
            if (props.inert || props.virtual) return
            const ids = new Set(rows.map((row) => row.node.id))
            tree.prune(ids)
            if (pending && ids.has(pending)) {
                setPendingFocus(null)
                tree.focus(pending)
                return
            }
            const focused = tree.focused()
            if (!focused || ids.has(focused)) return
            const active = document.activeElement
            if (
                !document.hasFocus() ||
                (active !== document.body && !tree.element(focused)?.contains(active))
            )
                return
            const ancestor = treeAncestors(props.nodes, focused).find((id) => ids.has(id))
            if (ancestor) return tree.focus(ancestor)
            if (props.selectedId) focusSelected()
            else tree.setFocused(null)
        },
    )
    const structure = () =>
        JSON.stringify(props.nodes.map(({ id, parentId, order }) => [id, parentId, order]))
    let restoreFocus: Id | null = null
    let restoreStructure = ""
    let restoreTimer: ReturnType<typeof setTimeout> | undefined
    onCleanup(() => clearTimeout(restoreTimer))
    createEffect(
        () => props.nodes,
        () => {
            const id = restoreFocus
            if (!id || structure() === restoreStructure) return
            restoreFocus = null
            clearTimeout(restoreTimer)
            requestAnimationFrame(() => {
                const row = tree.element(id)
                if (
                    document.hasFocus() &&
                    row &&
                    (document.activeElement === document.body ||
                        row.contains(document.activeElement))
                )
                    tree.focus(id)
            })
        },
    )
    const recover = (event: KeyboardEvent) => tree.recover(event, preferred())
    if (props.recoverFocus) {
        window.addEventListener("keydown", recover)
        onCleanup(() => window.removeEventListener("keydown", recover))
    }
    const clear = () => {
        setDragged(null)
        setDrop(null)
    }
    const dragOptions: TreeDragOptions<Id> = {
        flat: props.flat,
        dragged,
        setDragged: (id) => setDragged(() => id),
        target: drop,
        setTarget: setDrop,
        data: (id) => id,
        canDropChild: (target, source) => {
            const node = byId().get(target)?.node
            return (
                !!node &&
                !!props.canNest?.(node) &&
                !isDescendantOfNodes(props.nodes, target, source)
            )
        },
        move: (source, target, position) => {
            const node = byId().get(target)?.node
            if (!node) return
            const siblings = props.nodes.filter(
                (item) => item.parentId === target && item.id !== source,
            )
            props.onMove?.(
                source,
                position === "child" ? target : node.parentId,
                position === "child"
                    ? siblings.length
                    : siblingIndexNodes(props.nodes, source, target, position),
            )
        },
        clear,
        stopDropPropagation: true,
    }
    const drag = createTreeDrag(props.dragOptions ?? dragOptions)
    const dragTarget = () => (props.dragOptions ?? dragOptions).target()
    return (
        <ul
            class="tree-list"
            inert={props.inert || undefined}
            onKeyDown={(event: KeyboardEvent) => {
                if (
                    !props.inert &&
                    event.key.startsWith("Arrow") &&
                    event.shiftKey &&
                    (event.metaKey || event.ctrlKey) &&
                    !event.altKey
                ) {
                    restoreFocus = tree.focused()
                    restoreStructure = structure()
                    clearTimeout(restoreTimer)
                    restoreTimer = setTimeout(() => (restoreFocus = null), 2000)
                }
                props.onKeyDown?.(event, tree.focused())
                tree.keyDown(event)
            }}
            onMouseMove={tree.onMouseMove}
            onDragEnd={drag.end}
            onDragLeave={() => setDrop(null)}
        >
            <For each={visible().map((row) => row.node.id)}>
                {(id) => (
                    <Show when={byId().get(id)}>
                        {(row) => (
                            <TreeRow
                                class={props.rowClass?.(row().node)}
                                style={props.rowStyle?.(row().node)}
                                depth={row().depth}
                                active={props.selectedId === id}
                                focused={props.virtual && tree.keyboard() && tree.focused() === id}
                                tabbable={preferred() === id}
                                ref={(el) => tree.register(id, el)}
                                onFocus={() => tree.setFocused(() => id)}
                                onMouseDown={(event) => {
                                    if (props.virtual) event.preventDefault()
                                }}
                                onMouseEnter={() => {
                                    if (props.virtual) tree.pointer(id)
                                }}
                                onMouseMove={() => {
                                    if (props.virtual) tree.pointer(id)
                                }}
                                leading={props.leading?.(row().node, collapsed().has(id))}
                                hasChildren={row().hasChildren}
                                collapsed={collapsed().has(id)}
                                onToggle={() => toggle(id)}
                                draggable={
                                    (!!props.onMove || !!props.dragOptions) &&
                                    (typeof props.draggable === "function"
                                        ? props.draggable(row().node)
                                        : !!props.draggable)
                                }
                                drop={dragTarget()?.id === id ? dragTarget()?.position : null}
                                onClick={(event) => {
                                    event.stopPropagation()
                                    if (
                                        !props.onSelect ||
                                        (!props.canNest?.(row().node) &&
                                            (event.metaKey || event.ctrlKey))
                                    )
                                        props.onOpen(row().node, event)
                                    else props.onSelect?.(id)
                                }}
                                onAuxClick={(event) => props.onRowAuxClick?.(row().node, event)}
                                onContextMenu={(event) =>
                                    props.onRowContextMenu?.(row().node, event)
                                }
                                onDblClick={(event) => {
                                    event.stopPropagation()
                                    if (!props.onSelect) return
                                    if (props.canNest?.(row().node)) toggle(id)
                                    else props.onOpen(row().node, event)
                                }}
                                onDragStart={(event) => drag.start(id, event)}
                                onDragOver={(event) => drag.over(id, event)}
                                onDragLeave={(event) => drag.leave(id, event)}
                                onDrop={drag.drop}
                            >
                                {props.children(row().node)}
                            </TreeRow>
                        )}
                    </Show>
                )}
            </For>
            <Show when={!props.nodes.length && props.empty}>
                <li>{props.empty}</li>
            </Show>
        </ul>
    )
}

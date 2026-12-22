import type { JSX } from "@solidjs/web"
import { Show } from "solid-js"

import type { DropPosition } from "../dnd"
import { Icon } from "../Icon/Icon"

import "./TreeRow.css"

export const TreeRow = (props: {
    depth?: number
    focused?: boolean
    active?: boolean
    drop?: DropPosition | null
    class?: Record<string, boolean | undefined>
    style?: JSX.CSSProperties
    tabbable?: boolean
    ref?: (el: HTMLElement | undefined) => void
    draggable?: boolean
    leading?: JSX.Element
    hasChildren?: boolean
    collapsed?: boolean
    onToggle?: () => void
    onClick?: (event: MouseEvent) => void
    onAuxClick?: (event: MouseEvent) => void
    onDblClick?: (event: MouseEvent) => void
    onFocus?: (event: FocusEvent) => void
    onMouseDown?: (event: MouseEvent) => void
    onMouseMove?: (event: MouseEvent) => void
    onMouseEnter?: (event: MouseEvent) => void
    onContextMenu?: (event: MouseEvent) => void
    onDragStart?: (event: DragEvent) => void
    onDragOver?: (event: DragEvent) => void
    onDragLeave?: (event: DragEvent) => void
    onDrop?: (event: DragEvent) => void
    children?: JSX.Element
}) => {
    return (
        <li
            class={{
                "tree-row": true,
                "keyboard-focused": props.focused,
                active: props.active,
                "drop-before": props.drop === "before",
                "drop-after": props.drop === "after",
                "drop-child": props.drop === "child",
                ...props.class,
            }}
            style={{ "--depth": props.depth ?? 0, ...props.style }}
            data-tree-row=""
            tabindex={props.tabbable === undefined ? undefined : props.tabbable ? 0 : -1}
            ref={props.ref}
            draggable={props.draggable ? "true" : undefined}
            onClick={props.onClick}
            onAuxClick={props.onAuxClick}
            onDblClick={props.onDblClick}
            onFocus={props.onFocus}
            onMouseDown={props.onMouseDown}
            onMouseMove={props.onMouseMove}
            onMouseEnter={props.onMouseEnter}
            onContextMenu={props.onContextMenu}
            onDragStart={props.onDragStart}
            onDragOver={props.onDragOver}
            onDragLeave={props.onDragLeave}
            onDrop={props.onDrop}
        >
            <Show when={props.leading}>
                {(leading) => (
                    <span
                        class={{
                            "row-leading": true,
                            "has-children": props.hasChildren,
                            collapsed: props.hasChildren && props.collapsed,
                        }}
                    >
                        {leading()}
                        <Show when={props.hasChildren && props.onToggle}>
                            <button
                                class="chevron overlay"
                                type="button"
                                aria-label={props.collapsed ? "Expand" : "Collapse"}
                                onClick={(event) => {
                                    event.stopPropagation()
                                    props.onToggle?.()
                                }}
                            >
                                <Icon
                                    name={props.collapsed ? "chevron-right" : "chevron-down"}
                                    size={12}
                                />
                            </button>
                        </Show>
                    </span>
                )}
            </Show>
            {props.children}
        </li>
    )
}

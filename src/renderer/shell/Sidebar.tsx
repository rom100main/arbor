import { For, Show, createEffect, createMemo, createSignal } from "solid-js"

import type { ContainerId, TabId } from "../../shared/protocol"
import type { SidebarVisibility } from "../../shared/settings"
import {
    clearDragState,
    getDraggedTabId,
    isDescendantOf,
    setDraggedTabId,
    setTabDrop,
    siblingIndex,
    tabDropTarget,
} from "../common/dnd"
import { Favicon } from "../common/Favicon/Favicon"
import { Icon } from "../common/Icon/Icon"
import { useTabTreeFocus } from "../common/store/focus"
import { useSettings } from "../common/store/settings"
import { useSnapshot } from "../common/store/snapshot"
import { initTabMedia } from "../common/store/tab-media"
import { initTabScroll, useTabScroll } from "../common/store/tab-scroll"
import { Tree } from "../common/Tree/Tree"
import type { createTree } from "../common/Tree/tree-navigation"
import { ContainerChip } from "./sidebar/ContainerChip/ContainerChip"
import { createSwipeTracker } from "./sidebar/swipe"
import { countDescendants, formatTabChildCount } from "./sidebar/TabRow/child-counter"
import { TabContent } from "./sidebar/TabRow/TabContent"

import "./Sidebar.css"

export const Sidebar = (props: {
    visibility: SidebarVisibility
    open: boolean
    onFocusChange: (focused: boolean) => void
    onDismiss: () => void
}) => {
    void initTabMedia()
    void initTabScroll()
    const snapshot = useSnapshot()
    const collapsedIds = createMemo(
        () =>
            new Set(
                snapshot()
                    ?.tabs.filter((tab) => tab.collapsed)
                    .map((tab) => tab.id) ?? [],
            ),
    )
    const containerIds = createMemo(() => snapshot()?.containers.map((c) => c.id) ?? [])
    const activeIndex = createMemo(() => {
        const snap = snapshot()
        return snap ? snap.containers.findIndex((c) => c.id === snap.activeContainerId) : -1
    })
    const activeContainer = () => {
        const snap = snapshot()
        return snap?.containers.find((c) => c.id === snap.activeContainerId) ?? null
    }
    const collapsed = () => props.visibility === "compact" && !props.open

    let strip: HTMLDivElement | undefined

    // Keep the active container chip centered when the strip overflows.
    createEffect(
        () => snapshot()?.activeContainerId ?? null,
        (id) => {
            if (id === null || !strip) return
            const chip = strip.querySelector<HTMLButtonElement>(".container-chip.active")
            if (!chip) return
            strip.scrollTo({
                left: chip.offsetLeft - (strip.clientWidth - chip.offsetWidth) / 2,
                behavior: "smooth",
            })
        },
    )

    // --- pages: one tab tree per container, side by side, slid like a phone's home screens

    // Slide only once the first page is in place, so startup does not sweep across every container.
    const [animated, setAnimated] = createSignal(false)
    createEffect(activeIndex, (index) => {
        if (index < 0 || animated()) return
        requestAnimationFrame(() => requestAnimationFrame(() => setAnimated(true)))
    })

    // Trackpad swipe (deltaX): fingers right → next container, left → previous.
    // One swipe moves exactly one container.
    // Swiping past the last container auto-creates one.
    const swipeTracker = createSwipeTracker({
        onSwipe: (direction) => {
            const snap = snapshot()
            if (!snap) return
            const index = activeIndex()
            if (index === -1) return
            if (direction === 1 && index === snap.containers.length - 1) {
                void window.arbor.createContainer({})
                return
            }
            const target = snap.containers[index + direction]
            if (target) void window.arbor.switchContainer({ containerId: target.id })
        },
    })
    const onSwipeWheel = (event: WheelEvent): void => {
        if (!swipeTracker.handle(event.deltaX, event.deltaY)) return
        event.preventDefault()
    }

    let keyboardFocus = false
    const onFocusIn = (): void => {
        if (keyboardFocus) props.onFocusChange(true)
    }
    const onFocusOut = (event: FocusEvent & { currentTarget: HTMLElement }): void => {
        const next = event.relatedTarget
        if (next instanceof Node && event.currentTarget.contains(next)) return
        keyboardFocus = false
        props.onFocusChange(false)
    }

    return (
        <aside
            class={{
                sidebar: true,
                collapsed: collapsed(),
                stowed: props.visibility === "hidden" && !props.open,
            }}
            onWheel={onSwipeWheel}
            onFocusIn={onFocusIn}
            onFocusOut={onFocusOut}
        >
            <div class="sidebar-inner">
                <div class="sidebar-header">
                    <div class="container-strip" ref={(el) => (strip = el)}>
                        <div class="container-strip-inner">
                            <For each={snapshot()?.containers ?? []}>
                                {(container) => <ContainerChip container={container} />}
                            </For>
                            <button
                                class="container-chip add"
                                type="button"
                                aria-label="New container"
                                title="New container"
                                onClick={() => void window.arbor.createContainer({})}
                            >
                                <Icon name="plus" />
                            </button>
                        </div>
                    </div>
                    {/* Compact strip: the open container alone, standing in for the whole strip. */}
                    <Show when={activeContainer()}>
                        {(container) => (
                            <span
                                class="container-chip compact-container"
                                aria-hidden="true"
                                style={{
                                    color: "var(--color-accent-contrast)",
                                    "background-color": container().color,
                                }}
                            >
                                <Icon name={container().icon} />
                            </span>
                        )}
                    </Show>
                </div>
                <div class="tab-pager">
                    <div
                        class={{ "tab-track": true, animated: animated() }}
                        style={{ transform: `translateX(${-Math.max(0, activeIndex()) * 100}%)` }}
                    >
                        <For each={containerIds()}>
                            {(containerId) => (
                                <TabPage
                                    containerId={containerId}
                                    active={snapshot()?.activeContainerId === containerId}
                                    collapsedIds={collapsedIds()}
                                    focusRequest={useTabTreeFocus()()}
                                    onKeyboardFocus={() => (keyboardFocus = true)}
                                    onDismiss={props.onDismiss}
                                />
                            )}
                        </For>
                    </div>
                </div>
            </div>
        </aside>
    )
}

const TabPage = (props: {
    containerId: ContainerId
    active: boolean
    collapsedIds: ReadonlySet<TabId>
    focusRequest: number
    onKeyboardFocus: () => void
    onDismiss: () => void
}) => {
    const snapshot = useSnapshot()
    const tabs = createMemo(
        () => snapshot()?.tabs.filter((tab) => tab.containerId === props.containerId) ?? [],
    )
    const descendantCounts = createMemo(() => countDescendants(tabs()))
    const settings = useSettings()
    const scroll = useTabScroll()
    let tree: (ReturnType<typeof createTree<TabId>> & { focusSelected: () => void }) | undefined
    let handledRequest = 0
    createEffect(
        () => props.focusRequest,
        (request) => {
            if (request === handledRequest) return
            handledRequest = request
            if (props.active) tree?.focusSelected()
        },
    )
    const closeProtected = (): boolean => {
        const snap = snapshot()
        return snap !== null && snap.containers.length === 1 && snap.tabs.length === 1
    }

    const onKeyDown = (event: KeyboardEvent, focused: TabId | null): void => {
        if (focused === null || !props.active) return
        // Buttons in a row keep their own keyboard behavior.
        if (event.target instanceof HTMLElement && event.target.closest("button")) return

        const rows = tabs()
        const tab = rows.find((row) => row.id === focused)
        if (!tab) return
        if (
            event.key.toLowerCase() === "h" &&
            event.shiftKey &&
            !event.metaKey &&
            !event.ctrlKey &&
            !event.altKey
        ) {
            event.preventDefault()
            void window.arbor.hibernateTab({ tabId: focused })
            return
        }

        switch (event.key) {
            case "Delete":
            case "Backspace":
                event.preventDefault()
                if (!closeProtected()) void window.arbor.closeTab({ tabId: focused })
                return
            case "F2":
                event.preventDefault()
                window.arbor.openRenameModal({ kind: "tab", tabId: focused })
                return
            case "Escape":
                event.preventDefault()
                if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
                props.onDismiss()
                return
            default:
                return
        }
    }

    return (
        <div class="tab-page" inert={!props.active}>
            <Tree
                inert={!props.active}
                onReady={(controller) => (tree = controller)}
                nodes={tabs()}
                selectedId={snapshot()?.activeTabId}
                collapsed={props.collapsedIds}
                draggable
                canNest={() => true}
                onKeyboardFocus={props.onKeyboardFocus}
                onKeyDown={onKeyDown}
                rowClass={(tab) => ({ "tab-row": true, unloaded: tab.hibernated })}
                rowStyle={(tab) => ({
                    "--scroll-progress": `${
                        settings().tabScrollIndicator === "all" ||
                        (settings().tabScrollIndicator === "active" &&
                            snapshot()?.activeTabId === tab.id)
                            ? (scroll().get(tab.id) ?? 0)
                            : 0
                    }%`,
                })}
                leading={(tab, collapsed) => (
                    <>
                        <Favicon url={tab.favicon} grayscale={tab.hibernated} />
                        <Show
                            when={formatTabChildCount(
                                descendantCounts().get(tab.id) ?? 0,
                                collapsed,
                                settings().tabChildCounter,
                            )}
                        >
                            {(count) => (
                                <span class="tab-child-count" aria-hidden="true">
                                    {count()}
                                </span>
                            )}
                        </Show>
                    </>
                )}
                onToggle={(tabId) =>
                    void window.arbor.setCollapsed({
                        tabId,
                        collapsed: !props.collapsedIds.has(tabId),
                    })
                }
                onOpen={(tab) => void window.arbor.selectTab({ tabId: tab.id })}
                onRowAuxClick={(tab, event) => {
                    if (event.button !== 1) return
                    event.preventDefault()
                    event.stopPropagation()
                    if (!closeProtected()) void window.arbor.closeTab({ tabId: tab.id })
                }}
                onRowContextMenu={(tab, event) => {
                    event.preventDefault()
                    window.arbor.tabMenu({ tabId: tab.id, x: event.clientX, y: event.clientY })
                }}
                dragOptions={{
                    dragged: getDraggedTabId,
                    setDragged: setDraggedTabId,
                    target: () => {
                        const drop = tabDropTarget()
                        return drop ? { id: drop.tabId, position: drop.position } : null
                    },
                    setTarget: (target) =>
                        setTabDrop(target ? { tabId: target.id, position: target.position } : null),
                    data: (id) => tabs().find((tab) => tab.id === id)?.url ?? "",
                    canDropChild: (target, dragged) => {
                        const snap = snapshot()
                        return !!snap && !isDescendantOf(snap, target, dragged)
                    },
                    move: (dragged, target, position) => {
                        const snap = snapshot()
                        const tab = snap?.tabs.find((item) => item.id === target)
                        if (!snap || !tab) return
                        void window.arbor.moveTab({
                            tabId: dragged,
                            parentId: position === "child" ? target : tab.parentId,
                            index:
                                position === "child"
                                    ? 0
                                    : siblingIndex(snap, dragged, target, position),
                        })
                    },
                    clear: clearDragState,
                }}
            >
                {(tab) => <TabContent tab={tab} />}
            </Tree>
            <button
                class="tree-row tab-row new-tab"
                type="button"
                aria-label="New tab"
                title="New tab"
                onClick={() => void window.arbor.createTab({})}
            >
                <span class="row-leading" aria-hidden="true">
                    <Icon name="plus" size={14} />
                </span>
                <span class="tab-title">New tab</span>
            </button>
        </div>
    )
}

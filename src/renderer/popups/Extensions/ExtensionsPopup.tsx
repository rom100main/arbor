import { Show, createEffect, createSignal, onCleanup, onSettled } from "solid-js"

import { containerPartition } from "../../../shared/constants"
import { EmptyState } from "../../common/EmptyState/EmptyState"
import { PopupCard } from "../../common/PopupCard/PopupCard"
import { initState, useSnapshot } from "../../common/store/snapshot"
import { createTree } from "../../common/Tree/tree-navigation"

import "./ExtensionsPopup.css"

/**
 * The library's own right-click menu (and its `stopImmediatePropagation`)
 * lives on the `.action` button inside the open shadow root.
 * A capture listener on this ancestor runs first and stops the event before the target ever sees it.
 */
const actionFromEvent = (event: MouseEvent): HTMLElement | null => {
    for (const node of event.composedPath()) {
        if (node instanceof HTMLElement && node.classList.contains("action")) return node
    }
    return null
}

/** Rendered inside the frameless extensions popup window (?extensions query param). */
export const ExtensionsPopup = () => {
    void initState()
    const snapshot = useSnapshot()
    const activePartition = () => {
        const id = snapshot()?.activeContainerId
        return id ? containerPartition(id) : ""
    }

    // The action list renders into an open shadow root;
    // watch it to show a hint when no extensions are installed.
    const [hasActions, setHasActions] = createSignal(false)
    let actions: HTMLElement | undefined
    let card: HTMLDivElement | undefined
    let requestedHeight = 0
    let cleanupActions = (): void => {}
    onCleanup(() => cleanupActions())
    const buttons = (): HTMLButtonElement[] =>
        Array.from(actions?.shadowRoot?.querySelectorAll<HTMLButtonElement>(".action") ?? [])
    const tree = createTree({
        flat: true,
        rows: () => buttons().map((button) => ({ id: button.id, depth: 0 })),
        onActivate: (id) =>
            buttons()
                .find((button) => button.id === id)
                ?.click(),
    })
    const measure = (): void => {
        if (!card) return
        const overflow = actions ? actions.scrollHeight - actions.clientHeight : 0
        const border = card.offsetHeight - card.clientHeight
        const height = Math.min(card.scrollHeight + border + Math.max(0, overflow) + 12, 480)
        if (height === requestedHeight) return
        requestedHeight = height
        window.arbor.extensionsSetPopupHeight(height)
    }
    const watchActions = (el: HTMLElement): void => {
        const shadow = el.shadowRoot
        if (!shadow) return
        const sync = (): void => {
            setHasActions(shadow.querySelectorAll(".action").length > 0)
        }
        sync()
        new MutationObserver(sync).observe(shadow, { childList: true })
    }
    const watchNavigation = (el: HTMLElement): void => {
        cleanupActions()
        actions = el
        const shadow = el.shadowRoot
        if (!shadow) return
        const sync = (): void => {
            const current = Array.from(shadow.querySelectorAll<HTMLButtonElement>(".action"))
            tree.prune(new Set(current.map((button) => button.id)))
            for (const button of current) tree.register(button.id, button)
            queueMicrotask(measure)
        }
        sync()
        const mutations = new MutationObserver(sync)
        mutations.observe(shadow, { childList: true })
        const onFocus = (event: Event): void => {
            if (event.target instanceof HTMLButtonElement) tree.setFocused(event.target.id)
        }
        shadow.addEventListener("focusin", onFocus)
        const resize = new ResizeObserver(measure)
        resize.observe(el)
        cleanupActions = () => {
            mutations.disconnect()
            resize.disconnect()
            shadow.removeEventListener("focusin", onFocus)
            if (actions === el) actions = undefined
        }
    }

    const onKeyDown = (event: KeyboardEvent): void => {
        if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
        if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) return
        const current = buttons()
        if (!current.length) return
        const top = current[0].getBoundingClientRect().top
        const columns = current.filter(
            (button) => button.getBoundingClientRect().top === top,
        ).length
        const step = event.key === "ArrowUp" || event.key === "ArrowDown" ? columns : 1
        event.preventDefault()
        tree.move(event.key === "ArrowLeft" || event.key === "ArrowUp" ? -step : step)
    }
    window.addEventListener("keydown", onKeyDown)
    onCleanup(() => window.removeEventListener("keydown", onKeyDown))

    // Must pass screen coords: the library's menu lands in the wrong place on viewport coords.
    const onContextMenu = (event: MouseEvent): void => {
        const action = actionFromEvent(event)
        if (!action || !action.id) return
        event.preventDefault()
        event.stopPropagation()
        window.arbor.extensionsMenu({
            extensionId: action.id,
            screenX: event.screenX,
            screenY: event.screenY,
        })
    }

    // The window is sized to its content, like the omnibox popup.
    createEffect(
        () => hasActions(),
        () => queueMicrotask(measure),
    )

    onSettled(() => {
        card?.addEventListener("contextmenu", onContextMenu, { capture: true })
        return () => {
            card?.removeEventListener("contextmenu", onContextMenu, { capture: true })
        }
    })

    return (
        <div class="extensions-popup-root">
            <PopupCard class="extensions-card" ref={(el) => (card = el)}>
                <Show when={activePartition()}>
                    <browser-action-list
                        ref={(el) => {
                            watchActions(el)
                            watchNavigation(el)
                        }}
                        class="extension-actions"
                        partition={activePartition()}
                        alignment="top right"
                        onClick={() => window.arbor.extensionsClose()}
                    />
                </Show>
                <Show when={!hasActions()}>
                    <EmptyState>No extensions installed</EmptyState>
                </Show>
            </PopupCard>
        </div>
    )
}

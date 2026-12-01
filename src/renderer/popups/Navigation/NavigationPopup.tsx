import { For, Show, createEffect, createSignal, onCleanup } from "solid-js"

import type { NavigationPopup as NavigationPopupContext } from "../../../shared/protocol"
import { Favicon } from "../../common/Favicon/Favicon"
import { PopupCard } from "../../common/PopupCard/PopupCard"

import "../Omnibox/SuggestionRow.css"
import "./NavigationPopup.css"

export const NavigationPopup = () => {
    const [context, setContext] = createSignal<NavigationPopupContext | null>(null)
    onCleanup(window.arbor.onNavigationPopup(setContext))
    const onKeyDown = (event: KeyboardEvent): void => {
        if (event.key === "Escape") {
            event.preventDefault()
            window.arbor.navigationPopupClose()
            return
        }
        if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return
        if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
        const buttons = Array.from(
            list?.querySelectorAll<HTMLButtonElement>(".navigation-popup-row") ?? [],
        )
        if (buttons.length === 0) return
        event.preventDefault()
        const current = buttons.findIndex((button) => button === document.activeElement)
        const next =
            current < 0
                ? buttons.length - 1
                : Math.max(
                      0,
                      Math.min(buttons.length - 1, current + (event.key === "ArrowUp" ? -1 : 1)),
                  )
        buttons[next]?.focus()
    }
    window.addEventListener("keydown", onKeyDown)
    onCleanup(() => window.removeEventListener("keydown", onKeyDown))

    let list: HTMLDivElement | undefined
    let scrollFrame = 0
    createEffect(
        () => context(),
        (next) => {
            if (!next) return
            cancelAnimationFrame(scrollFrame)
            scrollFrame = requestAnimationFrame(() => {
                const buttons = list?.querySelectorAll<HTMLButtonElement>(".navigation-popup-row")
                buttons?.item(buttons.length - 1)?.focus()
            })
        },
    )
    onCleanup(() => cancelAnimationFrame(scrollFrame))

    return (
        <div class="navigation-popup-root">
            <PopupCard class="navigation-popup-card">
                <div class="navigation-popup-list" ref={(el) => (list = el)}>
                    <For each={context()?.entries ?? []}>
                        {(entry) => (
                            <button
                                class="suggestion-row navigation-popup-row"
                                type="button"
                                onClick={() => {
                                    const current = context()
                                    if (current)
                                        window.arbor.navigationPopupSelect({
                                            tabId: current.tabId,
                                            activeIndex: current.activeIndex,
                                            index: entry.index,
                                            url: entry.url,
                                        })
                                }}
                            >
                                <Favicon url={entry.favicon} />
                                <span class="suggestion-title" title={entry.title}>
                                    {entry.title}
                                </span>
                                <Show when={entry.title !== entry.url}>
                                    <span class="suggestion-url" title={entry.url}>
                                        {entry.url}
                                    </span>
                                </Show>
                            </button>
                        )}
                    </For>
                </div>
            </PopupCard>
        </div>
    )
}

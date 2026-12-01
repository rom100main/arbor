import { Show, createSignal, onCleanup } from "solid-js"

import type { NavigationPopup as NavigationPopupContext } from "../../../shared/protocol"
import { Favicon } from "../../common/Favicon/Favicon"
import { PopupCard } from "../../common/PopupCard/PopupCard"
import { Tree } from "../../common/Tree/Tree"

import "../Omnibox/SuggestionRow.css"
import "./NavigationPopup.css"

export const NavigationPopup = () => {
    const [context, setContext] = createSignal<NavigationPopupContext | null>(null)
    const select = (index: number): void => {
        const current = context()
        const entry = current?.entries.find((item) => item.index === index)
        if (current && entry)
            window.arbor.navigationPopupSelect({
                tabId: current.tabId,
                activeIndex: current.activeIndex,
                index: entry.index,
                url: entry.url,
            })
    }
    onCleanup(window.arbor.onNavigationPopup(setContext))
    const onKeyDown = (event: KeyboardEvent): void => {
        if (event.key === "Escape") {
            event.preventDefault()
            window.arbor.navigationPopupClose()
        }
    }
    window.addEventListener("keydown", onKeyDown)
    onCleanup(() => window.removeEventListener("keydown", onKeyDown))

    return (
        <div class="navigation-popup-root">
            <PopupCard class="navigation-popup-card">
                <div class="navigation-popup-list">
                    <Tree
                        recoverFocus
                        flat
                        focusRequest={-1}

                        nodes={(context()?.entries ?? []).map((entry, order) => ({
                            ...entry,
                            id: String(entry.index),
                            parentId: null,
                            order,
                        }))}
                        rowClass={() => ({ "suggestion-row": true, "navigation-popup-row": true })}
                        onOpen={(entry) => select(entry.index)}
                    >
                        {(entry) => (
                            <>
                                <Favicon url={entry.favicon} />
                                <span class="suggestion-title" title={entry.title}>
                                    {entry.title}
                                </span>
                                <Show when={entry.title !== entry.url}>
                                    <span class="suggestion-url" title={entry.url}>
                                        {entry.url}
                                    </span>
                                </Show>
                            </>
                        )}
                    </Tree>
                </div>
            </PopupCard>
        </div>
    )
}

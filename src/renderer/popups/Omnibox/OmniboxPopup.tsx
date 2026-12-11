import { createEffect, createMemo, createSignal } from "solid-js"

import { PopupCard } from "../../common/PopupCard/PopupCard"
import { initFavorites, useFavorites } from "../../common/store/favorites"
import { initHistory, useHistory } from "../../common/store/history"
import { useSettings } from "../../common/store/settings"
import { initState, useSnapshot } from "../../common/store/snapshot"
import { Tree } from "../../common/Tree/Tree"
import type { createTree } from "../../common/Tree/tree-navigation"
import { SuggestionRow } from "./SuggestionRow"
import { computeSuggestions, suggestionUrl } from "./suggestions"

import "./OmniboxPopup.css"

/** Rendered inside the frameless omnibox popup window (?omnibox query param). */
export const OmniboxPopup = () => {
    void initState()
    void initHistory()
    void initFavorites()
    const snapshot = useSnapshot()
    const settings = useSettings()
    const history = useHistory()
    const favorites = useFavorites()
    const [query, setQuery] = createSignal("")

    window.arbor.onOmniboxQuery(setQuery)

    const suggestions = createMemo(() =>
        computeSuggestions(
            snapshot(),
            query(),
            settings().searchTemplate,
            history().entries,
            favorites().nodes,
        ),
    )
    const suggestionCount = createMemo(() => suggestions().length)

    const activate = (index: number): void => {
        const suggestion = suggestions()[index]
        if (!suggestion) return
        window.arbor.omniboxActivate(
            suggestion.kind === "go"
                ? { kind: "go", query: suggestion.query }
                : suggestion.kind === "history"
                  ? { kind: "history", entryId: suggestion.entry.id }
                  : suggestion.kind === "favorite"
                    ? { kind: "favorite", favoriteId: suggestion.favorite.id }
                    : { kind: "tab", tabId: suggestion.tab.id },
        )
    }
    let tree: ReturnType<typeof createTree<string>> | undefined
    // Keyboard never leaves the omnibox input; the main window forwards it here.
    window.arbor.onOmniboxMoveSelection((delta) => tree?.move(delta))
    window.arbor.onOmniboxActivateSelected(() => activate(Number(tree?.focused() ?? 0)))
    // ArrowRight in the URL bar:
    // hand back the URL of the row the user picked,
    // so the bar holds it and the user can edit it.
    window.arbor.onOmniboxFillSelected(() => {
        const focused = tree?.focused()
        if (!tree?.keyboard() || focused === null || focused === undefined) return
        const suggestion = suggestions()[Number(focused)]
        const url = suggestion ? suggestionUrl(suggestion) : null
        if (url !== null) window.arbor.omniboxFill(url)
    })

    createEffect(
        () => query(),
        () => tree?.reset(),
    )

    let card: HTMLDivElement | undefined
    createEffect(
        () => suggestionCount(),
        (count) => {
            const height = card && count > 0 ? card.offsetHeight : 0
            window.arbor.omniboxSetPopupHeight(height + 12)
        },
    )

    return (
        <div class="omnibox-popup-root">
            <PopupCard class="omnibox-suggestions" ref={(el) => (card = el)}>
                <Tree
                    flat
                    virtual
                    nodes={suggestions().map((suggestion, order) => ({
                        id: String(order),
                        parentId: null,
                        order,
                        suggestion,
                    }))}
                    rowClass={() => ({ "suggestion-row": true })}
                    onReady={(controller) => (tree = controller)}
                    onOpen={(node) => activate(node.order)}
                >
                    {(node) => <SuggestionRow suggestion={node.suggestion} />}
                </Tree>
            </PopupCard>
        </div>
    )
}

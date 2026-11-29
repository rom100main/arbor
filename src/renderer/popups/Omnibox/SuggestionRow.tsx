import { Show, type Component } from "solid-js"

import { Favicon } from "../../common/Favicon/Favicon"
import { Icon } from "../../common/Icon/Icon"
import { useSnapshot } from "../../common/store/snapshot"
import type { Suggestion } from "./suggestions"

import "./SuggestionRow.css"

const URL_PATTERN = /^[a-z][a-z0-9+.-]*:/i
const LIKE_URL_PATTERN = /^([a-z0-9-]+\.)+[a-z]{2,}(:\d+)?(\/.*)?$/i

/** True when the raw omnibox input looks like a URL (scheme or bare host). */
export const isUrlLike = (input: string): boolean => {
    const trimmed = input.trim()
    if (trimmed.length === 0) return false
    return URL_PATTERN.test(trimmed) || LIKE_URL_PATTERN.test(trimmed)
}

export const SuggestionRow: Component<{
    suggestion: Suggestion
    highlighted: boolean
    onHover: () => void
    onActivate: () => void
}> = (props) => {
    const snapshot = useSnapshot()
    return (
        <div
            class={{ "suggestion-row": true, highlighted: props.highlighted }}
            onMouseDown={(event) => event.preventDefault()}
            onClick={props.onActivate}
            onMouseEnter={props.onHover}
        >
            {(() => {
                if (props.suggestion.kind === "go") {
                    const text =
                        props.suggestion.target.length > 0
                            ? props.suggestion.target
                            : props.suggestion.query
                    const isUrl = isUrlLike(props.suggestion.query)
                    return (
                        <>
                            <span class="suggestion-icon">
                                <Icon name={isUrl ? "link" : "search"} size={13} />
                            </span>
                            <span class="suggestion-title">{text}</span>
                        </>
                    )
                }
                if (props.suggestion.kind === "history") {
                    const entry = props.suggestion.entry
                    return (
                        <>
                            <Favicon url={entry.favicon} />
                            <span class="suggestion-title" title={entry.title || entry.url}>
                                {entry.title || entry.url}
                            </span>
                            <Show when={entry.title && entry.title !== entry.url}>
                                <span class="suggestion-url" title={entry.url}>
                                    {entry.url}
                                </span>
                            </Show>
                            <span class="suggestion-icon">
                                <Icon name="history" size={13} />
                            </span>
                        </>
                    )
                }
                if (props.suggestion.kind === "favorite") {
                    const favorite = props.suggestion.favorite
                    return (
                        <>
                            <Favicon url={favorite.favicon} />
                            <span
                                class="suggestion-title"
                                title={favorite.name || favorite.url || ""}
                            >
                                {favorite.name || favorite.url || ""}
                            </span>
                            <Show
                                when={
                                    favorite.url && favorite.name && favorite.name !== favorite.url
                                }
                            >
                                <span class="suggestion-url" title={favorite.url ?? ""}>
                                    {favorite.url}
                                </span>
                            </Show>
                            <span class="suggestion-icon">
                                <Icon name="star" size={13} />
                            </span>
                        </>
                    )
                }
                const tab = props.suggestion.tab
                const color =
                    snapshot()?.containers.find((c) => c.id === tab.containerId)?.color ??
                    "var(--color-text-faint)"
                return (
                    <>
                        <Favicon url={tab.favicon} />
                        <span
                            class="suggestion-title"
                            title={tab.userLabel || tab.title || tab.url}
                        >
                            {tab.userLabel || tab.title || tab.url}
                        </span>
                        <Show
                            when={
                                (tab.userLabel || tab.title) &&
                                (tab.userLabel || tab.title) !== tab.url
                            }
                        >
                            <span class="suggestion-url" title={tab.url}>
                                {tab.url}
                            </span>
                        </Show>
                        <span class="suggestion-icon">
                            <span class="suggestion-dot" style={{ "background-color": color }} />
                        </span>
                    </>
                )
            })()}
        </div>
    )
}

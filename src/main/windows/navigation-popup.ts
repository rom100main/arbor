import type { NavigationHistory } from "electron"

import type {
    HistoryEntry,
    NavigationDirection,
    NavigationPopup,
    TabId,
} from "../../shared/protocol"
import { stripFragment } from "../history/record"
import { internalFavicon } from "./internal-page-urls"

/** The closest entry is last, immediately above the toolbar, in either direction. */
export const navigationPopup = (
    history: NavigationHistory,
    tabId: TabId,
    direction: NavigationDirection,
    visited: readonly HistoryEntry[],
): NavigationPopup => {
    const activeIndex = history.getActiveIndex()
    const saved = new Map(visited.map((entry) => [stripFragment(entry.url), entry]))
    const entries = history.getAllEntries().flatMap((entry, index) => {
        if (direction === "back" ? index >= activeIndex : index <= activeIndex) return []
        const metadata = saved.get(stripFragment(entry.url))
        return [
            {
                index,
                url: entry.url,
                title: entry.title || metadata?.title || entry.url,
                favicon: internalFavicon(entry.url) ?? metadata?.favicon ?? null,
            },
        ]
    })
    if (direction === "forward") entries.reverse()
    return { tabId, activeIndex, entries }
}

/** The history may have changed since the popup was opened. */
export const selectNavigationEntry = (
    history: NavigationHistory,
    activeIndex: number,
    index: number,
    url: string,
): void => {
    if (history.getActiveIndex() !== activeIndex || history.getEntryAtIndex(index)?.url !== url)
        return
    history.goToIndex(index)
}

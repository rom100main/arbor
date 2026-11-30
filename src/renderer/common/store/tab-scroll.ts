import { createSignal } from "solid-js"

import type { TabId, TabScroll } from "../../../shared/protocol"

const [scroll, setScroll] = createSignal<ReadonlyMap<TabId, number>>(new Map())
export const useTabScroll = () => scroll

let initialization: Promise<void> | undefined
export const initTabScroll = (): Promise<void> => {
    if (initialization) return initialization
    initialization = (async () => {
        let loading = true
        const updated = new Set<TabId>()
        const apply = ({ tabId, percent }: TabScroll): void => {
            if (loading) updated.add(tabId)
            setScroll((current) => {
                const next = new Map(current)
                if (percent === 0) next.delete(tabId)
                else next.set(tabId, percent)
                return next
            })
        }
        const unsubscribe = window.arbor.onTabScroll(apply)
        try {
            const reply = await window.arbor.getTabScroll()
            for (const entry of reply.value) if (!updated.has(entry.tabId)) apply(entry)
            loading = false
        } catch (error) {
            unsubscribe()
            initialization = undefined
            throw error
        }
    })()
    return initialization
}

import { ipcRenderer } from "electron"

import { TAB_EVENTS } from "../shared/ipc/channels"

// Only the top-level view represents a tab, embedded frames must not replace its progress.
if (process.isMainFrame) {
    let scroller: Element | null = null
    let lastPercent = -1
    let timer: ReturnType<typeof setTimeout> | undefined

    const documentScroller = (): Element | null =>
        document.scrollingElement ?? document.documentElement

    const report = (): void => {
        timer = undefined
        if (!scroller?.isConnected) scroller = documentScroller()
        const element = scroller
        const distance = element ? element.scrollHeight - element.clientHeight : 0
        const percent =
            distance > 0 && element
                ? Math.round(Math.max(0, Math.min(1, element.scrollTop / distance)) * 100)
                : 0
        if (percent === lastPercent) return
        lastPercent = percent
        ipcRenderer.send(TAB_EVENTS.scroll, percent)
    }

    const schedule = (): void => {
        if (timer === undefined) timer = setTimeout(report, 75)
    }

    const sizes = new ResizeObserver(schedule)
    const observe = (): void => {
        sizes.disconnect()
        const elements = new Set([
            document.documentElement,
            document.body,
            scroller,
            scroller?.firstElementChild,
        ])
        for (const element of elements) if (element) sizes.observe(element)
    }

    window.addEventListener(
        "scroll",
        (event) => {
            const target = event.target
            const next =
                target instanceof Element &&
                target !== document.body &&
                target !== document.documentElement
                    ? target
                    : documentScroller()
            if (next !== scroller) {
                scroller = next
                observe()
            }
            schedule()
        },
        { capture: true, passive: true },
    )
    window.addEventListener("resize", schedule, { passive: true })
    window.addEventListener(
        "DOMContentLoaded",
        () => {
            scroller = documentScroller()
            observe()
            schedule()
        },
        { once: true },
    )
    window.addEventListener("load", schedule, { once: true })
    schedule()
}

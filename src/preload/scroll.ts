import { ipcRenderer } from "electron"

import { TAB_EVENTS } from "../shared/ipc/channels"

/** One pinch step per interval: a pinch is a stream of wheel events, not one per step. */
const PINCH_ZOOM_INTERVAL_MS = 120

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

    // A trackpad pinch reaches the page as a stream of ctrl+wheel events
    // (Chromium's own synthesis):
    // the browser process never sees them, so the pinch is reported from here,
    // one step per interval.
    // Bubble phase, so a page that zooms itself (maps, PDF viewers) keeps its pinch,
    // and preventDefault, so the page does not also act on it.
    let lastPinchZoom = 0
    window.addEventListener(
        "wheel",
        (event) => {
            if (!event.ctrlKey || event.defaultPrevented || event.deltaY === 0) return
            event.preventDefault()
            if (Date.now() - lastPinchZoom < PINCH_ZOOM_INTERVAL_MS) return
            lastPinchZoom = Date.now()
            ipcRenderer.send(TAB_EVENTS.zoom, event.deltaY < 0 ? 1 : -1)
        },
        { passive: false },
    )
}

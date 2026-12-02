/**
 * Page zoom: one controller per window, one code path per change.
 *
 * Every zoom change steps the active tab's page through the same preset factors as Chrome,
 * then publishes the new percent: the zoom popup shows while it is not 100.
 * The pages run in `isolated` zoom mode, so each tab keeps its own zoom,
 * a trackpad pinch is reported by the page preload as a step to apply here.
 */
import { Effect } from "effect"

import type { IpcPushService } from "../ipc/router"
import type { ViewHandle } from "./host"
import type { Overlays } from "./overlays"

/** Chrome's preset zoom factors, from 25% to 500%. */
export const ZOOM_FACTORS = [
    0.25,
    1 / 3,
    0.5,
    2 / 3,
    0.75,
    0.8,
    0.9,
    1,
    1.1,
    1.25,
    1.5,
    1.75,
    2,
    2.5,
    3,
    4,
    5,
] as const

/** A zoom factor as the percent the UI shows. */
export const zoomPercent = (factor: number): number => Math.round(factor * 100)

/** Presets closer than this to `factor` count as the one it is already at. */
const FACTOR_EPSILON = 1e-9

/** The next preset strictly beyond `factor` in `direction`, clamped at the ends. */
export const stepZoomFactor = (factor: number, direction: 1 | -1): number => {
    if (direction === 1) {
        return (
            ZOOM_FACTORS.find((preset) => preset > factor + FACTOR_EPSILON) ??
            ZOOM_FACTORS[ZOOM_FACTORS.length - 1]
        )
    }
    const below = [...ZOOM_FACTORS].reverse().find((preset) => preset < factor - FACTOR_EPSILON)
    return below ?? ZOOM_FACTORS[0]
}

export interface ZoomController {
    /** Step the active tab's zoom (or reset it to 100%) and sync the popup. */
    readonly apply: (direction: 1 | -1 | 0) => Effect.Effect<void>
    /** Sync the popup with the active tab's zoom: shown unless it is 100%. */
    readonly sync: () => Effect.Effect<void>
}

/**
 * The zoom of the active tab only:
 * a request from a page that is no longer active (a late pinch event)
 * must not zoom the tab the user switched to.
 */
export const makeZoom = (deps: {
    readonly activeView: Effect.Effect<ViewHandle | undefined>
    readonly overlays: Overlays
    readonly pushes: IpcPushService
}): ZoomController => {
    const { activeView, overlays, pushes } = deps

    /** Tell every renderer the percent, and show the popup unless it is 100. */
    const publish = (factor: number): Effect.Effect<void> =>
        Effect.gen(function* () {
            const percent = zoomPercent(factor)
            yield* pushes.push("zoom", percent)
            if (percent === 100) overlays.hideZoomPopup()
            else overlays.showZoomPopup(percent)
        })

    const liveView = Effect.map(activeView, (view) =>
        view && !view.webContents.isDestroyed() ? view : undefined,
    )

    return {
        apply: (direction) =>
            Effect.gen(function* () {
                const view = yield* liveView
                if (!view) return
                const contents = view.webContents
                const next =
                    direction === 0 ? 1 : stepZoomFactor(contents.getZoomFactor(), direction)
                contents.setZoomFactor(next)
                yield* publish(next)
            }),
        sync: () =>
            Effect.gen(function* () {
                const view = yield* liveView
                yield* publish(view ? view.webContents.getZoomFactor() : 1)
            }),
    }
}

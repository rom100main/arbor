import { createSignal, onCleanup } from "solid-js"

import { Button } from "../../common/Button/Button"
import { PopupCard } from "../../common/PopupCard/PopupCard"

import "./ZoomPopup.css"

const MIN_PERCENT = 25
const MAX_PERCENT = 500

/** Rendered inside the zoom popup window (?zoom query param). */
export const ZoomPopup = () => {
    const [percent, setPercent] = createSignal(100)
    onCleanup(window.arbor.onZoom((value) => setPercent(value)))

    return (
        <div class="zoom-popup-root">
            <PopupCard class="zoom-popup">
                <Button
                    icon="minus"
                    ariaLabel="Zoom out"
                    title="Zoom out (Cmd/Ctrl+-)"
                    disabled={percent() <= MIN_PERCENT}
                    onClick={() => void window.arbor.zoomOut()}
                />
                <span class="zoom-percent" aria-live="polite">
                    {percent()}%
                </span>
                <Button
                    icon="plus"
                    ariaLabel="Zoom in"
                    title="Zoom in (Cmd/Ctrl+Plus)"
                    disabled={percent() >= MAX_PERCENT}
                    onClick={() => void window.arbor.zoomIn()}
                />
                <Button
                    class="zoom-reset"
                    ariaLabel="Reset zoom"
                    title="Reset zoom (Cmd/Ctrl+Shift+0)"
                    disabled={percent() === 100}
                    onClick={() => void window.arbor.zoomReset()}
                >
                    Reset
                </Button>
            </PopupCard>
        </div>
    )
}

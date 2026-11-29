import type { NavigationState, TabId } from "../../../../shared/protocol"
import { Button } from "../../../common/Button/Button"

import "./NavButtons.css"

export const NavButtons = (props: { tabId: TabId | null; navigation: NavigationState }) => {
    // Middle click, and Cmd/Ctrl+click, open the destination in a background tab.
    const step =
        (direction: "goBack" | "goForward") =>
        (event: MouseEvent): void => {
            if (props.tabId === null) return
            if (event.metaKey || event.ctrlKey) {
                event.preventDefault()
                void window.arbor[direction]({ tabId: props.tabId, background: true })
                return
            }
            void window.arbor[direction]({ tabId: props.tabId })
        }
    const openInBackground =
        (direction: "goBack" | "goForward") =>
        (event: MouseEvent): void => {
            if (event.button !== 1 || props.tabId === null) return
            event.preventDefault()
            void window.arbor[direction]({ tabId: props.tabId, background: true })
        }
    const showHistory =
        (direction: "back" | "forward") =>
        (event: MouseEvent): void => {
            event.preventDefault()
            if (props.tabId === null || !(event.currentTarget instanceof HTMLElement)) return
            const rect = event.currentTarget.getBoundingClientRect()
            const bar = event.currentTarget.closest<HTMLElement>(".toolbar")
            const transform = bar ? getComputedStyle(bar).transform : "none"
            const offset = transform === "none" ? 0 : new DOMMatrixReadOnly(transform).m42
            window.arbor.navigationPopupOpen({
                tabId: props.tabId,
                direction,
                anchor: { x: rect.x, y: rect.y - offset, width: rect.width },
            })
        }

    return (
        <div class="nav-buttons">
            <Button
                icon="arrow-left"
                ariaLabel="Back"
                disabled={props.tabId === null || !props.navigation.canGoBack}
                onClick={step("goBack")}
                onAuxClick={openInBackground("goBack")}
                onContextMenu={showHistory("back")}
            />
            <Button
                icon="arrow-right"
                ariaLabel="Forward"
                disabled={props.tabId === null || !props.navigation.canGoForward}
                onClick={step("goForward")}
                onAuxClick={openInBackground("goForward")}
                onContextMenu={showHistory("forward")}
            />
            <Button
                icon="reload"
                ariaLabel="Reload"
                disabled={props.tabId === null}
                onClick={() =>
                    props.tabId !== null && void window.arbor.reload({ tabId: props.tabId })
                }
            />
        </div>
    )
}

import type { JSX } from "@solidjs/web"

import "./PopupCard.css"

/** Fit a popup to its content, including the card border and any scrollable overflow. */
export const popupContentHeight = (card: HTMLElement, max: number): number => {
    const list = card.querySelector<HTMLElement>(".popup-list")
    const maxListHeight = list ? Number.parseFloat(getComputedStyle(list).maxHeight) : NaN
    const remaining =
        list && Number.isFinite(maxListHeight)
            ? Math.max(0, maxListHeight - list.offsetHeight)
            : Infinity
    const overflow = list
        ? Math.min(Math.max(0, list.scrollHeight - list.clientHeight), remaining)
        : 0
    const border = card.offsetHeight - card.clientHeight
    return Math.min(card.scrollHeight + border + overflow + 12, max)
}

export const PopupCard = (props: {
    class?: string
    ref?: (el: HTMLDivElement) => void
    children?: JSX.Element
}) => (
    <div class={props.class ? `popup-card ${props.class}` : "popup-card"} ref={props.ref}>
        {props.children}
    </div>
)

export const PopupHeader = (props: { children?: JSX.Element }) => (
    <header class="popup-header">{props.children}</header>
)

export const PopupFooter = (props: { children?: JSX.Element }) => (
    <footer class="popup-footer">{props.children}</footer>
)

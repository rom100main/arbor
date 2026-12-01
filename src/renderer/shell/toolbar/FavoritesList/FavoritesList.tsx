import { onCleanup } from "solid-js"

import { Button } from "../../../common/Button/Button"

export const FavoritesListButton = () => {
    let button: HTMLButtonElement | undefined
    const toggle = (): void => {
        if (!button) return
        const rect = button.getBoundingClientRect()
        const bar = button.closest<HTMLElement>(".toolbar")
        const transform = bar ? getComputedStyle(bar).transform : "none"
        const offset = transform === "none" ? 0 : new DOMMatrixReadOnly(transform).m42
        window.arbor.favoritesToggle({
            anchor: { x: rect.x, y: rect.y - offset, width: rect.width, height: rect.height },
            mode: "list",
            favoriteId: null,
        })
    }
    onCleanup(
        window.arbor.onToolbarShortcut((target) => {
            if (target === "favorites") toggle()
        }),
    )
    return (
        <Button
            icon="bookmark"
            ariaLabel="Favorites"
            title="Favorites"
            ref={(el) => (button = el)}
            onClick={toggle}
        />
    )
}

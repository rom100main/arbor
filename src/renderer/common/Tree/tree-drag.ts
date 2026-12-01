import { dropPosition, leftRow, type DropPosition } from "../dnd"

/** Shared drag interaction, callers supply their tree's move rules and drag state. */
export type TreeDragOptions<Id> = {
    readonly dragged: () => Id | null
    readonly setDragged: (id: Id) => void
    readonly target: () => { id: Id; position: DropPosition } | null
    readonly setTarget: (target: { id: Id; position: DropPosition } | null) => void
    readonly data: (id: Id) => string
    readonly canDropChild: (target: Id, dragged: Id) => boolean
    readonly move: (dragged: Id, target: Id, position: DropPosition) => void
    readonly clear: () => void
    readonly flat?: boolean
    readonly stopDropPropagation?: boolean
}

export const createTreeDrag = <Id>(options: TreeDragOptions<Id>) => ({
    start: (id: Id, event: DragEvent): void => {
        options.setDragged(id)
        if (!event.dataTransfer) return
        event.dataTransfer.effectAllowed = "move"
        event.dataTransfer.setData("text/plain", options.data(id))
    },
    over: (id: Id, event: DragEvent): void => {
        const dragged = options.dragged()
        if (dragged === null || dragged === id) return
        let position = dropPosition(event)
        if (position === "child" && options.flat) {
            const row = event.currentTarget
            if (!(row instanceof HTMLElement)) return
            const rect = row.getBoundingClientRect()
            position = event.clientY < rect.top + rect.height / 2 ? "before" : "after"
        }
        if (!position || (position === "child" && !options.canDropChild(id, dragged))) return
        event.preventDefault()
        if (event.dataTransfer) event.dataTransfer.dropEffect = "move"
        options.setTarget({ id, position })
    },
    leave: (id: Id, event: DragEvent): void => {
        if (options.target()?.id === id && leftRow(event)) options.setTarget(null)
    },
    drop: (event: DragEvent): void => {
        event.preventDefault()
        if (options.stopDropPropagation) event.stopPropagation()
        const target = options.target()
        const dragged = options.dragged()
        if (target === null || dragged === null) return
        options.move(dragged, target.id, target.position)
        options.clear()
    },
    end: options.clear,
})

import type { TabChildCounter } from "../../../../shared/settings"

export interface TreeParentLink<Id extends string> {
    readonly id: Id
    readonly parentId: Id | null
}

/** Count all descendants (entire subtree) for every node in the tree. */
export const countDescendants = <Id extends string>(
    nodes: readonly TreeParentLink<Id>[],
): ReadonlyMap<Id, number> => {
    const childrenByParent = new Map<Id, Id[]>()
    for (const node of nodes) {
        if (node.parentId === null) continue
        const children = childrenByParent.get(node.parentId)
        if (children) children.push(node.id)
        else childrenByParent.set(node.parentId, [node.id])
    }

    const memo = new Map<Id, number>()
    const visiting = new Set<Id>()
    const count = (id: Id): { total: number; cyclic: boolean } => {
        const cached = memo.get(id)
        if (cached !== undefined) return { total: cached, cyclic: false }
        visiting.add(id)
        let total = 0
        let cyclic = false
        for (const child of childrenByParent.get(id) ?? []) {
            if (visiting.has(child)) {
                cyclic = true
                continue
            }
            const sub = count(child)
            total += 1 + sub.total
            if (sub.cyclic) cyclic = true
        }
        visiting.delete(id)
        if (!cyclic) memo.set(id, total)
        return { total, cyclic }
    }

    const result = new Map<Id, number>()
    for (const node of nodes) {
        result.set(node.id, count(node.id).total)
    }
    return result
}

/** Format a tab's descendant badge according to its collapsed state and the user's setting. */
export const formatTabChildCount = (
    descendantCount: number,
    collapsed: boolean,
    mode: TabChildCounter,
): string | null => {
    if (descendantCount <= 0 || mode === "off") return null
    if (mode === "collapsed" && !collapsed) return null
    return descendantCount > 99 ? "99+" : String(descendantCount)
}

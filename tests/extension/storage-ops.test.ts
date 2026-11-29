import { describe, expect, it } from "vite-plus/test"

import {
    applyExtStorageOp,
    emptyExtStorageAreas,
    fromPersistedExtStorage,
    toPersistedExtStorage,
    type ExtStorageAreas,
} from "../../src/main/extension/storage-ops"
import type { ExtStorageOp } from "../../src/shared/extension-storage"

const run = (areas: ExtStorageAreas, ...ops: ExtStorageOp[]) => {
    let current = areas
    let result: unknown
    for (const op of ops) {
        const step = applyExtStorageOp(current, op)
        current = step.areas
        result = step.result
    }
    return { areas: current, result }
}

describe("extension storage ops", () => {
    it("aliases sync/managed onto local (electron-chrome-extensions semantics)", () => {
        const { areas } = run(emptyExtStorageAreas(), {
            op: "set",
            area: "sync",
            items: { k: "v" },
        })
        expect(areas.local).toEqual({ k: "v" })
        expect(areas.session).toEqual({})

        const viaManaged = applyExtStorageOp(areas, { op: "get", area: "managed", keys: "k" })
        expect(viaManaged.result).toEqual({ k: "v" })
    })

    it("does not mutate the input areas", () => {
        const before = emptyExtStorageAreas()
        applyExtStorageOp(before, { op: "set", area: "local", items: { x: 1 } })
        expect(before.local).toEqual({})
    })
})

describe("extension storage persist format", () => {
    it("round-trips local items only (session is memory-only)", () => {
        const extensions: Record<string, ExtStorageAreas> = {
            ext1: { local: { ps: "blob" }, session: { live: 1 } },
        }
        const restored = fromPersistedExtStorage(toPersistedExtStorage(extensions))
        expect(restored).toEqual({
            ext1: { local: { ps: "blob" }, session: {} },
        })
    })

    it("rejects unknown versions and bad shapes", () => {
        expect(fromPersistedExtStorage(null)).toBeNull()
        expect(fromPersistedExtStorage({ version: 2, extensions: {} })).toBeNull()
        expect(fromPersistedExtStorage({ version: 1, extensions: [] })).toBeNull()
    })

    it("skips non-object extension entries", () => {
        const restored = fromPersistedExtStorage({
            version: 1,
            extensions: { ok: { a: 1 }, bad: "nope" },
        })
        expect(restored).toEqual({ ok: { local: { a: 1 }, session: {} } })
    })
})

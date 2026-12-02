import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"

import { Effect } from "effect"
import { afterEach, describe, expect, it } from "vite-plus/test"

import {
    cleanClosedContainerPartitions,
    closedContainerPartitions,
} from "../src/main/persistence/container-partitions"
import { createContainer } from "../src/main/state/containers"
import { toPersisted } from "../src/main/state/persist"
import { initialState } from "../src/main/state/state"
import { ok } from "./support/domain"

const active = "container-11111111-1111-4111-8111-111111111111" as const
const closed = "container-22222222-2222-4222-8222-222222222222" as const
const repaired = "container-33333333-3333-4333-8333-333333333333" as const
const dirname = (id: string) => `container-${id}`
const tempDirs: string[] = []

const setup = async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "arbor-partitions-"))
    tempDirs.push(root)
    const partitions = path.join(root, "Partitions")
    await mkdir(partitions)
    await Promise.all(
        [active, closed, repaired].map(async (id) => {
            const dir = path.join(partitions, dirname(id))
            await mkdir(dir)
            await writeFile(path.join(dir, "data"), id)
        }),
    )
    const state = toPersisted(
        ok(createContainer(initialState(), { id: active, tabId: "tab-1", now: 0 })),
    )
    return { root, partitions, state }
}

afterEach(async () => {
    await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

describe("closed container partition cleanup", () => {
    it("removes only closed UUID partitions and preserves all IDs in the saved file", async () => {
        const { root, partitions, state } = await setup()
        state.containers.push({ ...state.containers[0], id: repaired, activeTabId: null })
        await writeFile(path.join(root, "state.json"), JSON.stringify(state))
        await mkdir(path.join(partitions, "arbor-test-partition"))
        const target = path.join(root, "other")
        await mkdir(target)
        await writeFile(path.join(target, "data"), "keep")
        await symlink(
            target,
            path.join(partitions, "container-container-44444444-4444-4444-8444-444444444444"),
        )

        const candidates = await Effect.runPromise(closedContainerPartitions(root))
        const createdLater = path.join(
            partitions,
            "container-container-55555555-5555-4555-8555-555555555555",
        )
        await mkdir(createdLater)
        await writeFile(path.join(createdLater, "data"), "keep")
        await Effect.runPromise(cleanClosedContainerPartitions(candidates))

        await expect(
            readFile(path.join(partitions, dirname(active), "data"), "utf8"),
        ).resolves.toBe(active)
        await expect(
            readFile(path.join(partitions, dirname(repaired), "data"), "utf8"),
        ).resolves.toBe(repaired)
        await expect(
            readFile(path.join(partitions, dirname(closed), "data")),
        ).rejects.toMatchObject({ code: "ENOENT" })
        await expect(readFile(path.join(target, "data"), "utf8")).resolves.toBe("keep")
        await expect(readFile(path.join(createdLater, "data"), "utf8")).resolves.toBe("keep")
        await expect(
            readFile(path.join(partitions, "arbor-test-partition")),
        ).rejects.not.toMatchObject({ code: "ENOENT" })
    })

    it.each(["missing", "invalid", "version", "unidentifiable"])(
        "does not remove anything when the saved state is %s",
        async (condition) => {
            const { root, partitions, state } = await setup()
            const content =
                condition === "invalid"
                    ? "invalid JSON"
                    : condition === "version"
                      ? JSON.stringify({ ...state, version: 999 })
                      : JSON.stringify({ ...state, containers: [...state.containers, {}] })
            if (condition !== "missing") await writeFile(path.join(root, "state.json"), content)
            const candidates = await Effect.runPromise(closedContainerPartitions(root))
            await Effect.runPromise(cleanClosedContainerPartitions(candidates))
            await expect(
                readFile(path.join(partitions, dirname(closed), "data"), "utf8"),
            ).resolves.toBe(closed)
        },
    )
})

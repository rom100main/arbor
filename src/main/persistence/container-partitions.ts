import { readdir, rm } from "node:fs/promises"
import path from "node:path"

import { Effect } from "effect"

import { fromPersisted } from "../state/persist"
import { readJson } from "./json-file"

// Only directories created from Arbor's UUID container IDs are eligible for removal.
const containerDirectory =
    /^container-container-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

/** Preserve every ID in the source file, including containers the state repair may drop. */
const savedContainerIds = (data: unknown): Set<string> | null => {
    if (
        !fromPersisted(data) ||
        typeof data !== "object" ||
        data === null ||
        !("containers" in data)
    )
        return null
    if (!Array.isArray(data.containers)) return null
    const ids = new Set<string>()
    for (const container of data.containers) {
        if (
            typeof container !== "object" ||
            container === null ||
            !("id" in container) ||
            typeof container.id !== "string" ||
            !container.id.startsWith("container-")
        )
            return null
        ids.add(`container-${container.id}`)
    }
    return ids
}

/** Snapshot candidates before the window can create or reopen any containers. */
export const closedContainerPartitions = (userData: string): Effect.Effect<ReadonlyArray<string>> =>
    Effect.gen(function* () {
        const ids = yield* readJson(path.join(userData, "state.json"), savedContainerIds).pipe(
            Effect.catch((error) =>
                Effect.as(
                    Effect.logWarning("Skipping container cleanup: state unavailable", error),
                    null,
                ),
            ),
        )
        if (ids === null) return []

        const partitions = path.join(userData, "Partitions")
        const entries = yield* Effect.tryPromise(() =>
            readdir(partitions, { withFileTypes: true }),
        ).pipe(
            Effect.catch((error) =>
                Effect.as(
                    Effect.logWarning("Skipping container cleanup: cannot read partitions", error),
                    [],
                ),
            ),
        )
        return entries
            .filter(
                (entry) =>
                    entry.isDirectory() &&
                    containerDirectory.test(entry.name) &&
                    !ids.has(entry.name),
            )
            .map((entry) => path.join(partitions, entry.name))
    })

/** Remove the startup snapshot in the background once the window has opened. */
export const cleanClosedContainerPartitions = (
    partitions: ReadonlyArray<string>,
): Effect.Effect<void> =>
    Effect.gen(function* () {
        for (const partition of partitions) {
            yield* Effect.tryPromise(() => rm(partition, { recursive: true, force: true })).pipe(
                Effect.catch((error) =>
                    Effect.logWarning(
                        `Could not remove closed container partition ${path.basename(partition)}`,
                        error,
                    ),
                ),
            )
        }
    })

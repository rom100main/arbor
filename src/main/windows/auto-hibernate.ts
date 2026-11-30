import { Effect, Schedule } from "effect"

import type { AutoHibernationMode } from "../../shared/settings"
import { SettingsStore } from "../settings"
import { BrowserStore } from "../state/store"
import type { TabMediaController } from "./tab-media"

const IDLE_MS: Record<AutoHibernationMode, number | null> = {
    aggressive: 30 * 60_000,
    normal: 60 * 60_000,
    never: null,
}

/** Periodically check the current setting and hibernate tabs past its inactivity limit. */
export const autoHibernate = (media: TabMediaController) =>
    Effect.gen(function* () {
        const settings = yield* SettingsStore
        const store = yield* BrowserStore
        yield* Effect.gen(function* () {
            const idleForMs = IDLE_MS[(yield* settings.get).autoHibernation]
            if (idleForMs !== null)
                yield* store.hibernateInactiveTabs(idleForMs, () => media.audibleTabIds())
        }).pipe(Effect.repeat(Schedule.spaced("1 minute")))
    })

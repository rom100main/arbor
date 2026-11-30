import { EventEmitter } from "node:events"

import { Effect } from "effect"
import { TestClock } from "effect/testing"
import type { WebContents } from "electron"
import { beforeEach, describe, expect, it, vi } from "vite-plus/test"

import { SettingsStore } from "../src/main/settings"
import { initialState } from "../src/main/state/state"
import { BrowserStore } from "../src/main/state/store"
import { autoHibernate } from "../src/main/windows/auto-hibernate"
import { TabMediaController } from "../src/main/windows/tab-media"
import { runTest, settle } from "./support/effect"
import { files } from "./support/memory-fs"

vi.mock("node:fs", () => import("./support/memory-fs"))
beforeEach(() => files.clear())

const audioView = (audible: boolean, muted: boolean) => {
    let playingSound = audible
    let isMuted = muted
    const contents = Object.assign(new EventEmitter(), {
        isDestroyed: () => false,
        isCurrentlyAudible: () => playingSound,
        isAudioMuted: () => isMuted,
    })
    return {
        // oxlint-disable-next-line typescript/no-unsafe-type-assertion
        contents: contents as unknown as WebContents,
        setAudible: (value: boolean) => (playingSound = value),
        setMuted: (value: boolean) => (isMuted = value),
    }
}

describe("automatic hibernation", () => {
    it("keeps audible unmuted tabs awake, then hibernates them after mute or silence", () =>
        runTest(
            Effect.scoped(
                Effect.gen(function* () {
                    const settings = yield* SettingsStore
                    const store = yield* BrowserStore.make(initialState())
                    const media = new TabMediaController(() => {})
                    yield* settings.set({ autoHibernation: "aggressive" })
                    yield* store.createContainer()
                    const mutedLater = (yield* store.snapshot).activeTabId!
                    const mutedView = audioView(true, false)
                    media.attach(mutedLater, mutedView.contents)
                    const stoppedLater = yield* store.createTab()
                    const stoppedView = audioView(true, false)
                    media.attach(stoppedLater, stoppedView.contents)
                    const alreadyMuted = yield* store.createTab()
                    media.attach(alreadyMuted, audioView(true, true).contents)
                    const silent = yield* store.createTab()
                    media.attach(silent, audioView(false, false).contents)
                    const active = yield* store.createTab()
                    yield* autoHibernate(media).pipe(
                        Effect.provideService(SettingsStore, settings),
                        Effect.provideService(BrowserStore, store),
                        Effect.forkScoped,
                    )
                    yield* settle
                    yield* TestClock.adjust("30 minutes")
                    let state = yield* store.state
                    expect(state.tabs.get(mutedLater)!.hibernated).toBe(false)
                    expect(state.tabs.get(stoppedLater)!.hibernated).toBe(false)
                    expect(state.tabs.get(alreadyMuted)!.hibernated).toBe(true)
                    expect(state.tabs.get(silent)!.hibernated).toBe(true)
                    expect(state.tabs.get(active)!.hibernated).toBe(false)

                    mutedView.setMuted(true)
                    stoppedView.setAudible(false)
                    yield* TestClock.adjust("1 minute")
                    state = yield* store.state
                    expect(state.tabs.get(mutedLater)!.hibernated).toBe(true)
                    expect(state.tabs.get(stoppedLater)!.hibernated).toBe(true)
                }).pipe(Effect.provide(SettingsStore.layer("/data/settings.json"))),
            ),
        ))

    it("starts inactivity when a tab is left, and never hibernates the current tab", () =>
        runTest(
            Effect.scoped(
                Effect.gen(function* () {
                    const settings = yield* SettingsStore
                    const store = yield* BrowserStore.make(initialState())
                    yield* store.createContainer()
                    const first = (yield* store.snapshot).activeTabId!
                    yield* autoHibernate(new TabMediaController(() => {})).pipe(
                        Effect.provideService(SettingsStore, settings),
                        Effect.provideService(BrowserStore, store),
                        Effect.forkScoped,
                    )
                    yield* settle
                    yield* TestClock.adjust("2 hours")
                    expect((yield* store.state).tabs.get(first)!.hibernated).toBe(false)
                    yield* store.createTab()
                    const current = (yield* store.snapshot).activeTabId!
                    yield* TestClock.adjust("59 minutes")
                    expect((yield* store.state).tabs.get(first)!.hibernated).toBe(false)
                    yield* TestClock.adjust("1 minute")
                    expect((yield* store.state).tabs.get(first)!.hibernated).toBe(true)
                    expect((yield* store.state).tabs.get(current)!.hibernated).toBe(false)
                    yield* store.selectTab(first)
                    expect((yield* store.state).tabs.get(first)!.hibernated).toBe(false)
                    yield* TestClock.adjust("2 hours")
                    expect((yield* store.state).tabs.get(first)!.hibernated).toBe(false)
                    expect((yield* store.state).tabs.get(current)!.hibernated).toBe(true)
                }).pipe(Effect.provide(SettingsStore.layer("/data/settings.json"))),
            ),
        ))

    it("respects Never and applies Aggressive after the setting changes", () =>
        runTest(
            Effect.scoped(
                Effect.gen(function* () {
                    const settings = yield* SettingsStore
                    const store = yield* BrowserStore.make(initialState())
                    yield* settings.set({ autoHibernation: "never" })
                    yield* store.createContainer()
                    const first = (yield* store.snapshot).activeTabId!
                    yield* store.createTab()
                    yield* autoHibernate(new TabMediaController(() => {})).pipe(
                        Effect.provideService(SettingsStore, settings),
                        Effect.provideService(BrowserStore, store),
                        Effect.forkScoped,
                    )
                    yield* settle
                    yield* TestClock.adjust("2 hours")
                    expect((yield* store.state).tabs.get(first)!.hibernated).toBe(false)
                    yield* settings.set({ autoHibernation: "aggressive" })
                    yield* TestClock.adjust("1 minute")
                    expect((yield* store.state).tabs.get(first)!.hibernated).toBe(true)
                    const current = (yield* store.snapshot).activeTabId!
                    yield* store.createTab()
                    yield* TestClock.adjust("29 minutes")
                    expect((yield* store.state).tabs.get(current)!.hibernated).toBe(false)
                    yield* TestClock.adjust("1 minute")
                    expect((yield* store.state).tabs.get(current)!.hibernated).toBe(true)
                }).pipe(Effect.provide(SettingsStore.layer("/data/settings.json"))),
            ),
        ))
})

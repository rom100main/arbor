import { Context, Effect, Exit, Layer, Scope } from "effect"
import { beforeEach, describe, expect, it, vi } from "vite-plus/test"

import { fromPersistedSettings, SettingsStore } from "../src/main/settings"
import { SettingsRejected } from "../src/shared/errors"
import { DEFAULT_SETTINGS } from "../src/shared/settings"
import { runTest } from "./support/effect"
import { files } from "./support/memory-fs"

vi.mock("node:fs", () => import("./support/memory-fs"))
beforeEach(() => files.clear())

const FILE = "/data/settings.json"

/** A settings store over the in-memory files; closing `scope` writes what is pending, as quitting does. */
const open = () =>
    Effect.gen(function* () {
        const scope = yield* Scope.make()
        const context = yield* Layer.buildWithScope(SettingsStore.layer(FILE), scope)
        return { store: Context.get(context, SettingsStore), scope }
    })

const onDisk = (): unknown => JSON.parse(files.get(FILE)!)

describe("fromPersistedSettings", () => {
    it("repairs individual bad fields instead of rejecting the file", () => {
        const restored = fromPersistedSettings({
            searchTemplate: "https://duckduckgo.com/",
            theme: "neon",
            pinnedExtensionIds: ["a", "a", "", 3],
            sidebarVisibility: "folded",
            tabScrollIndicator: "everywhere",
            tabChildCounter: "sometimes",
            autoHibernation: "invalid",
            urlBarVisibility: 1,
        })
        expect(restored).not.toBeNull()
        expect(restored!.searchTemplate).toBe(DEFAULT_SETTINGS.searchTemplate)
        expect(restored!.theme).toBe("system")
        expect(restored!.pinnedExtensionIds).toEqual(["a"])
        expect(restored!.sidebarVisibility).toBe(DEFAULT_SETTINGS.sidebarVisibility)
        expect(restored!.tabScrollIndicator).toBe("active")
        expect(restored!.tabChildCounter).toBe("collapsed")
        expect(restored!.autoHibernation).toBe("normal")
        expect(restored!.urlBarVisibility).toBe(DEFAULT_SETTINGS.urlBarVisibility)
    })

    it("cleans disabled sites: trims, dedupes, drops junk", () => {
        expect(
            fromPersistedSettings({
                adblockDisabledSites: ["  *.example.com  ", "*.example.com", "", 7, null],
            })?.adblockDisabledSites,
        ).toEqual(["*.example.com"])
        // A non-array value falls back to the default list.
        expect(
            fromPersistedSettings({ adblockDisabledSites: "nope" })?.adblockDisabledSites,
        ).toEqual([])
    })

    it("keeps a valid file intact", () => {
        const payload = {
            searchTemplate: "https://kagi.com/search?q=%s",
            theme: "dark",
            pinnedExtensionIds: ["ext-a", "ext-b"],
            sidebarVisibility: "compact",
            urlBarVisibility: "hidden",
        }
        expect(fromPersistedSettings(payload)).toEqual({
            ...payload,
            tabScrollIndicator: DEFAULT_SETTINGS.tabScrollIndicator,
            tabChildCounter: DEFAULT_SETTINGS.tabChildCounter,
            autoHibernation: DEFAULT_SETTINGS.autoHibernation,
            downloadAskWhereToSave: true,
            historyEnabled: DEFAULT_SETTINGS.historyEnabled,
            historyRetention: DEFAULT_SETTINGS.historyRetention,
            adblockEnabled: DEFAULT_SETTINGS.adblockEnabled,
            adblockDisabledSites: DEFAULT_SETTINGS.adblockDisabledSites,
            newTabBackgroundKind: DEFAULT_SETTINGS.newTabBackgroundKind,
            newTabBackgroundColor: DEFAULT_SETTINGS.newTabBackgroundColor,
            newTabBackgroundImage: DEFAULT_SETTINGS.newTabBackgroundImage,
            newTabShowSearchBar: DEFAULT_SETTINGS.newTabShowSearchBar,
        })
    })
})

describe("settings store", () => {
    it("persists automatic hibernation and rejects invalid modes", () =>
        runTest(
            Effect.gen(function* () {
                const first = yield* open()
                expect((yield* first.store.get).autoHibernation).toBe("normal")
                yield* first.store.set({ autoHibernation: "aggressive" })
                yield* Scope.close(first.scope, Exit.void)
                const second = yield* open()
                expect((yield* second.store.get).autoHibernation).toBe("aggressive")
                expect(
                    yield* Effect.flip(second.store.set({ autoHibernation: "other" })),
                ).toBeInstanceOf(SettingsRejected)
                yield* second.store.set({ autoHibernation: "never" })
                yield* Scope.close(second.scope, Exit.void)
                expect((yield* (yield* open()).store.get).autoHibernation).toBe("never")
            }),
        ))

    it("persists the tab scroll indicator setting and rejects unknown modes", () =>
        runTest(
            Effect.gen(function* () {
                const first = yield* open()
                expect((yield* first.store.get).tabScrollIndicator).toBe("active")
                yield* first.store.set({ tabScrollIndicator: "all" })
                yield* Scope.close(first.scope, Exit.void)

                const second = yield* open()
                expect((yield* second.store.get).tabScrollIndicator).toBe("all")
                expect(
                    yield* Effect.flip(second.store.set({ tabScrollIndicator: "other" })),
                ).toBeInstanceOf(SettingsRejected)
                yield* second.store.set({ tabScrollIndicator: "off" })
                expect((yield* second.store.get).tabScrollIndicator).toBe("off")
                yield* Scope.close(second.scope, Exit.void)
                expect((yield* (yield* open()).store.get).tabScrollIndicator).toBe("off")
            }),
        ))

    it("persists the tab child counter setting and rejects unknown modes", () =>
        runTest(
            Effect.gen(function* () {
                const first = yield* open()
                expect((yield* first.store.get).tabChildCounter).toBe("collapsed")
                yield* first.store.set({ tabChildCounter: "all" })
                yield* Scope.close(first.scope, Exit.void)

                const second = yield* open()
                expect((yield* second.store.get).tabChildCounter).toBe("all")
                expect(
                    yield* Effect.flip(second.store.set({ tabChildCounter: "other" })),
                ).toBeInstanceOf(SettingsRejected)
                yield* second.store.set({ tabChildCounter: "off" })
                expect((yield* second.store.get).tabChildCounter).toBe("off")
                yield* Scope.close(second.scope, Exit.void)
                expect((yield* (yield* open()).store.get).tabChildCounter).toBe("off")
            }),
        ))

    it("loads what a previous run wrote", () =>
        runTest(
            Effect.gen(function* () {
                const first = yield* open()
                yield* first.store.set({
                    theme: "dark",
                    searchTemplate: "https://kagi.com/search?q=%s",
                })
                yield* Scope.close(first.scope, Exit.void)
                expect(fromPersistedSettings(onDisk())).toEqual({
                    theme: "dark",
                    searchTemplate: "https://kagi.com/search?q=%s",
                    pinnedExtensionIds: [],
                    sidebarVisibility: DEFAULT_SETTINGS.sidebarVisibility,
                    tabScrollIndicator: DEFAULT_SETTINGS.tabScrollIndicator,
                    tabChildCounter: DEFAULT_SETTINGS.tabChildCounter,
                    autoHibernation: DEFAULT_SETTINGS.autoHibernation,
                    urlBarVisibility: DEFAULT_SETTINGS.urlBarVisibility,
                    downloadAskWhereToSave: DEFAULT_SETTINGS.downloadAskWhereToSave,
                    historyEnabled: DEFAULT_SETTINGS.historyEnabled,
                    historyRetention: DEFAULT_SETTINGS.historyRetention,
                    adblockEnabled: DEFAULT_SETTINGS.adblockEnabled,
                    adblockDisabledSites: DEFAULT_SETTINGS.adblockDisabledSites,
                    newTabBackgroundKind: DEFAULT_SETTINGS.newTabBackgroundKind,
                    newTabBackgroundColor: DEFAULT_SETTINGS.newTabBackgroundColor,
                    newTabBackgroundImage: DEFAULT_SETTINGS.newTabBackgroundImage,
                    newTabShowSearchBar: DEFAULT_SETTINGS.newTabShowSearchBar,
                })

                const reloaded = yield* (yield* open()).store.get
                expect(reloaded.theme).toBe("dark")
                expect(reloaded.searchTemplate).toBe("https://kagi.com/search?q=%s")
            }),
        ))

    it("rejects a template with no %s and writes nothing", () =>
        runTest(
            Effect.gen(function* () {
                const first = yield* open()
                yield* first.store.set({ theme: "light" })
                yield* Scope.close(first.scope, Exit.void)
                const before = onDisk()

                const { store, scope } = yield* open()
                const error = yield* Effect.flip(
                    store.set({ searchTemplate: "https://duckduckgo.com/" }),
                )
                expect(error).toBeInstanceOf(SettingsRejected)
                expect((yield* store.get).searchTemplate).toBe(DEFAULT_SETTINGS.searchTemplate)
                yield* Scope.close(scope, Exit.void)
                // Disk still holds what the last accepted write left there.
                expect(onDisk()).toEqual(before)
                expect(before).toMatchObject({ theme: "light" })
            }),
        ))

    it("drops unknown keys in a patch", () =>
        runTest(
            Effect.gen(function* () {
                const { store, scope } = yield* open()
                const next = yield* store.set({ theme: "dark", injected: "nope" })
                expect(next).not.toHaveProperty("injected")
                yield* Scope.close(scope, Exit.void)
                expect(onDisk()).not.toHaveProperty("injected")
            }),
        ))

    it("rejects a bad new-tab color and image, and repairs a bad file", () =>
        runTest(
            Effect.gen(function* () {
                const { store } = yield* open()
                const badColor = yield* Effect.flip(store.set({ newTabBackgroundColor: "red" }))
                expect(badColor).toBeInstanceOf(SettingsRejected)
                const badImage = yield* Effect.flip(
                    store.set({ newTabBackgroundImage: "https://example.com/bg.png" }),
                )
                expect(badImage).toBeInstanceOf(SettingsRejected)

                const repaired = fromPersistedSettings({
                    newTabBackgroundColor: "red",
                    newTabBackgroundImage: "https://example.com/bg.png",
                })
                expect(repaired?.newTabBackgroundColor).toBe(DEFAULT_SETTINGS.newTabBackgroundColor)
                expect(repaired?.newTabBackgroundImage).toBeNull()
            }),
        ))

    it("pins in order, dedupes, and unpins", () =>
        runTest(
            Effect.gen(function* () {
                const { store } = yield* open()
                yield* store.pin("ext-bbb")
                yield* store.pin("ext-aaa")
                yield* store.pin("ext-bbb")
                expect((yield* store.get).pinnedExtensionIds).toEqual(["ext-bbb", "ext-aaa"])

                yield* store.unpin("ext-gone")
                expect((yield* store.get).pinnedExtensionIds).toEqual(["ext-bbb", "ext-aaa"])

                yield* store.unpin("ext-bbb")
                expect((yield* store.get).pinnedExtensionIds).toEqual(["ext-aaa"])
            }),
        ))
})

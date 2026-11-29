import { EventEmitter } from "node:events"
import { createContext, runInContext } from "node:vm"

import type { WebContents } from "electron"
import { describe, expect, it, vi } from "vite-plus/test"

import { TabMediaController } from "../src/main/windows/tab-media"

const mediaElement = (paused: boolean) => ({
    paused,
    ended: false,
    isConnected: true,
    pause() {
        this.paused = true
    },
    async play() {
        this.paused = false
    },
})

const frameWith = (elements: ReturnType<typeof mediaElement>[]) => {
    const context = createContext({ document: { querySelectorAll: () => elements } })
    return { executeJavaScript: async (script: string) => runInContext(script, context) }
}

const contentsWith = (frames: ReturnType<typeof frameWith>[]) => {
    const emitter = new EventEmitter()
    let muted = false
    const contents = Object.assign(emitter, {
        mainFrame: { framesInSubtree: frames },
        isDestroyed: () => false,
        isCurrentlyAudible: () => true,
        isAudioMuted: () => muted,
        setAudioMuted: (value: boolean) => (muted = value),
    })
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion
    return contents as unknown as WebContents
}

describe("tab media", () => {
    it("pauses and resumes playing media across frames without starting other videos", async () => {
        const playing = mediaElement(false)
        const unrelated = mediaElement(true)
        const embedded = mediaElement(false)
        const contents = contentsWith([frameWith([playing, unrelated]), frameWith([embedded])])
        const media = new TabMediaController(() => {})
        media.attach("tab-a", contents)
        contents.emit("media-started-playing")
        await vi.waitFor(() => expect(media.snapshot()[0]?.playback).toBe("playing"))

        await media.togglePlayback("tab-a")
        expect(playing.paused).toBe(true)
        expect(embedded.paused).toBe(true)
        expect(media.snapshot()[0]?.playback).toBe("paused")
        await media.togglePlayback("tab-a")
        expect(playing.paused).toBe(false)
        expect(embedded.paused).toBe(false)
        expect(unrelated.paused).toBe(true)
    })

    it("mutes the whole tab and discards live state when its view closes", async () => {
        const contents = contentsWith([frameWith([mediaElement(false)])])
        const media = new TabMediaController(() => {})
        media.attach("tab-a", contents)
        contents.emit("media-started-playing")
        await vi.waitFor(() => expect(media.snapshot()).toHaveLength(1))
        media.toggleMute("tab-a")
        await vi.waitFor(() => expect(media.snapshot()[0]?.muted).toBe(true))
        media.remove("tab-a")
        expect(media.snapshot()).toEqual([])
    })
})

import type { WebContents } from "electron"

import type { TabId, TabMedia, TabMediaSnapshot } from "../../shared/protocol"

// A frame remembers only elements that have actually played.
// This avoids starting unrelated videos or ads when the user resumes a paused tab.
const inspectMedia = `(() => {
    const key = Symbol.for("arbor.tabMedia")
    const state = globalThis[key] ||= { last: [] }
    const media = Array.from(document.querySelectorAll("audio, video"))
    const playing = media.filter((item) => !item.paused && !item.ended)
    if (playing.length) state.last = playing
    state.last = state.last.filter((item) => item.isConnected && !item.ended)
    return { playing: playing.length > 0, available: state.last.length > 0 }
})()`

const pauseMedia = `(() => {
    const key = Symbol.for("arbor.tabMedia")
    const state = globalThis[key] ||= { last: [] }
    const playing = Array.from(document.querySelectorAll("audio, video"))
        .filter((item) => !item.paused && !item.ended)
    if (playing.length) state.last = playing
    for (const item of playing) item.pause()
})()`

const resumeMedia = `(() => {
    const state = globalThis[Symbol.for("arbor.tabMedia")]
    for (const item of state?.last || []) {
        if (item.isConnected && item.paused && !item.ended) void item.play().catch(() => {})
    }
})()`

/** Live media controls for views; removed with the view, not written to the tab store. */
export class TabMediaController {
    private readonly views = new Map<TabId, WebContents>()
    private readonly states = new Map<TabId, TabMedia>()
    private readonly revisions = new Map<TabId, number>()
    private readonly publish: (state: TabMediaSnapshot) => void

    constructor(publish: (state: TabMediaSnapshot) => void) {
        this.publish = publish
    }

    snapshot(): TabMediaSnapshot {
        return [...this.states.values()]
    }

    attach(tabId: TabId, contents: WebContents): void {
        this.views.set(tabId, contents)
        const refresh = (): void => void this.refresh(tabId, contents)
        contents.on("audio-state-changed", refresh)
        contents.on("media-started-playing", refresh)
        contents.on("media-paused", refresh)
        contents.on("did-navigate", () => {
            this.states.delete(tabId)
            refresh()
        })
    }

    remove(tabId: TabId): void {
        this.views.delete(tabId)
        this.revisions.delete(tabId)
        if (this.states.delete(tabId)) this.publish(this.snapshot())
    }

    toggleMute(tabId: TabId): void {
        const contents = this.views.get(tabId)
        if (!contents || contents.isDestroyed()) return
        contents.setAudioMuted(!contents.isAudioMuted())
        void this.refresh(tabId, contents)
    }

    async togglePlayback(tabId: TabId): Promise<void> {
        const contents = this.views.get(tabId)
        const playback = this.states.get(tabId)?.playback
        if (!contents || contents.isDestroyed() || !playback) return
        await this.runInFrames(contents, playback === "playing" ? pauseMedia : resumeMedia)
        await this.refresh(tabId, contents)
    }

    private async runInFrames(contents: WebContents, script: string): Promise<unknown[]> {
        try {
            return await Promise.all(
                contents.mainFrame.framesInSubtree.map(async (frame) => {
                    try {
                        return await frame.executeJavaScript(script, true)
                    } catch {
                        // A frame may have navigated or disappeared while the action was running.
                        return null
                    }
                }),
            )
        } catch {
            // The main frame can disappear as its tab closes.
            return []
        }
    }

    private async refresh(tabId: TabId, contents: WebContents): Promise<void> {
        if (contents.isDestroyed() || this.views.get(tabId) !== contents) return
        const revision = (this.revisions.get(tabId) ?? 0) + 1
        this.revisions.set(tabId, revision)
        const frames = await this.runInFrames(contents, inspectMedia)
        if (
            contents.isDestroyed() ||
            this.views.get(tabId) !== contents ||
            this.revisions.get(tabId) !== revision
        )
            return
        const has = (key: "playing" | "available"): boolean =>
            frames.some(
                (frame) =>
                    typeof frame === "object" && frame !== null && Reflect.get(frame, key) === true,
            )
        const next: TabMedia = {
            tabId,
            audible: contents.isCurrentlyAudible(),
            muted: contents.isAudioMuted(),
            playback: has("playing") ? "playing" : has("available") ? "paused" : null,
        }
        if (!next.audible && !next.muted && next.playback === null) this.states.delete(tabId)
        else this.states.set(tabId, next)
        this.publish(this.snapshot())
    }
}

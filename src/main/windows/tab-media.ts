import type { WebContents } from "electron"

import type { TabId, TabMedia, TabMediaSnapshot } from "../../shared/protocol"

type MediaAction = "inspect" | "pause" | "resume"

/** Runs in the page: it must not depend on variables or imports outside this function. */
const mediaInFrame = (action: MediaAction): { playing: boolean; available: boolean } | void => {
    const key = Symbol.for("arbor.tabMedia")
    const existing: { last: HTMLMediaElement[] } | undefined = Reflect.get(globalThis, key)

    if (action === "resume") {
        if (!existing) return
        const play = async (item: HTMLMediaElement): Promise<void> => {
            try {
                await item.play()
            } catch {
                // A page may reject playback, for example when the media is no longer available.
            }
        }
        for (const item of existing.last) {
            if (item.isConnected && item.paused && !item.ended) void play(item)
        }
        return
    }

    const playing = Array.from(document.querySelectorAll<HTMLMediaElement>("audio, video")).filter(
        (item) => !item.paused && !item.ended,
    )
    // Remember only elements that have played, so resume does not start unrelated videos or ads.
    // Leave globalThis untouched on pages with no active media.
    const last = (playing.length > 0 ? playing : (existing?.last ?? [])).filter(
        (item) => item.isConnected && !item.ended,
    )
    if (last.length > 0) Reflect.set(globalThis, key, { last })
    else if (existing) Reflect.deleteProperty(globalThis, key)

    if (action === "pause") {
        for (const item of playing) item.pause()
        return
    }
    return { playing: playing.length > 0, available: last.length > 0 }
}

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

    /** Read live audio state, so a tab that just started playing is not hibernated. */
    audibleTabIds(): ReadonlySet<TabId> {
        const audible = new Set<TabId>()
        for (const [tabId, contents] of this.views) {
            if (
                !contents.isDestroyed() &&
                contents.isCurrentlyAudible() &&
                !contents.isAudioMuted()
            ) {
                audible.add(tabId)
            }
        }
        return audible
    }

    attach(tabId: TabId, contents: WebContents): void {
        this.views.set(tabId, contents)
        const refresh = (): void => void this.refresh(tabId, contents)
        contents.on("audio-state-changed", refresh)
        contents.on("media-started-playing", refresh)
        contents.on("media-paused", refresh)
        contents.on("did-navigate", () => {
            // Clear stale playback state without injecting JS into newly navigated pages.
            this.revisions.set(tabId, (this.revisions.get(tabId) ?? 0) + 1)
            if (this.states.delete(tabId)) this.publish(this.snapshot())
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
        await this.runInFrames(contents, playback === "playing" ? "pause" : "resume")
        await this.refresh(tabId, contents)
    }

    private async runInFrames(contents: WebContents, action: MediaAction): Promise<unknown[]> {
        // Electron evaluates source in each frame, after TypeScript has compiled this function.
        const script = `(${mediaInFrame.toString()})(${JSON.stringify(action)})`
        try {
            return await Promise.all(
                contents.mainFrame.framesInSubtree.map(async (frame) => {
                    try {
                        // Only resume requires user activation (HTMLMediaElement.play).
                        // Passive inspection must never synthesize a user gesture in the page.
                        return await frame.executeJavaScript(script, action === "resume")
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
        const frames = await this.runInFrames(contents, "inspect")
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

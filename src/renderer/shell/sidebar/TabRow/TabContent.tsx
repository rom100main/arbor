import { Show } from "solid-js"

import type { TabNode } from "../../../../shared/protocol"
import { displayTabLabel } from "../../../../shared/url"
import { Icon } from "../../../common/Icon/Icon"
import { useSnapshot } from "../../../common/store/snapshot"
import { useTabMedia } from "../../../common/store/tab-media"

import "./TabRow.css"

export const TabContent = (props: { tab: TabNode }) => {
    const snapshot = useSnapshot()
    const media = useTabMedia()
    const tabMedia = () => media().find((entry) => entry.tabId === props.tab.id)
    const label = () => displayTabLabel(props.tab)
    // The last tab of the last container cannot be closed (domain guard).
    const closeProtected = () => {
        const snap = snapshot()
        return snap !== null && snap.containers.length === 1 && snap.tabs.length === 1
    }
    const close = (): void => {
        if (closeProtected()) return
        void window.arbor.closeTab({ tabId: props.tab.id })
    }
    return (
        <>
            <span class="tab-title">{label()}</span>{" "}
            <Show when={tabMedia()}>
                {(state) => (
                    <>
                        <Show when={state().playback}>
                            <button
                                class="tab-media"
                                type="button"
                                aria-label={
                                    state().playback === "playing" ? "Pause media" : "Play media"
                                }
                                title={
                                    state().playback === "playing" ? "Pause media" : "Play media"
                                }
                                onClick={(event) => {
                                    event.stopPropagation()
                                    void window.arbor.mediaTogglePlayback({ tabId: props.tab.id })
                                }}
                            >
                                <Icon
                                    name={
                                        state().playback === "playing"
                                            ? "player-pause"
                                            : "player-play"
                                    }
                                    size={14}
                                />
                            </button>
                        </Show>
                        <button
                            class="tab-media"
                            type="button"
                            aria-label={state().muted ? "Unmute tab" : "Mute tab"}
                            title={state().muted ? "Unmute tab" : "Mute tab"}
                            onClick={(event) => {
                                event.stopPropagation()
                                void window.arbor.mediaToggleMute({ tabId: props.tab.id })
                            }}
                        >
                            <Icon name={state().muted ? "volume-off" : "volume"} size={14} />
                        </button>
                    </>
                )}
            </Show>
            <Show when={!closeProtected()}>
                <button
                    class="tab-close"
                    type="button"
                    aria-label="Close tab"
                    onClick={(event) => {
                        event.stopPropagation()
                        close()
                    }}
                >
                    <Icon name="x" size={12} />
                </button>
            </Show>
        </>
    )
}

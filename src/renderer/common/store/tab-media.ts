import { createSignal } from "solid-js"

import type { TabMediaSnapshot } from "../../../shared/protocol"
import { createInit } from "./init-store"

const [media, setMedia] = createSignal<TabMediaSnapshot>([])

export const useTabMedia = () => media
export const initTabMedia = createInit<TabMediaSnapshot>({
    subscribe: (callback) => window.arbor.onTabMedia(callback),
    fetch: async () => (await window.arbor.getTabMedia()).value,
    apply: setMedia,
})

import { createSignal } from "solid-js"

import type { BrowserSnapshot } from "../../../shared/protocol"
import { createInit } from "./init-store"

const [snapshot, setSnapshot] = createSignal<BrowserSnapshot | null>(null)

export const initState = createInit<BrowserSnapshot | null>({
    subscribe: (callback) => window.arbor.onState(callback),
    fetch: async () => (await window.arbor.getSnapshot()).value,
    apply: (value) => setSnapshot(value),
})

export const useSnapshot = () => snapshot

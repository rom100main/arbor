import type { ArborApi } from "../shared/ipc/contract"

declare global {
    interface Window {
        arbor: ArborApi & {
            /** The disk path of a dropped File, read by the preload's `webUtils`. */
            getPathForFile(file: File): string
        }
    }
}

export {}

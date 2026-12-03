/**
 * Files dragged in from the filesystem open as tabs.
 *
 * Registered once by the renderer entry,
 * so it covers the shell and every internal page (new tab, settings, history…):
 * a drop on Arbor's own chrome never navigates anything away.
 * Drops on web content never reach this code:
 * main turns those into child tabs instead (`will-navigate` in electron-host).
 */

import { fileUrlFromPath } from "../../shared/url"

const hasFiles = (dataTransfer: DataTransfer): boolean =>
    Array.from(dataTransfer.types).includes("Files")

const openDroppedFiles = (event: DragEvent): void => {
    const { dataTransfer } = event
    if (dataTransfer === null || !hasFiles(dataTransfer)) return
    event.preventDefault()
    for (const file of dataTransfer.files) {
        // A File built in JS (not dropped from disk) has no path to open.
        const path = window.arbor.getPathForFile(file)
        if (path.length === 0) continue
        void window.arbor.createTab({ url: fileUrlFromPath(path) })
    }
}

export const registerFileDrop = (): void => {
    // Cancelling dragover is what lets the drop fire at all.
    window.addEventListener("dragover", (event) => {
        if (event.dataTransfer !== null && hasFiles(event.dataTransfer)) {
            event.preventDefault()
        }
    })
    window.addEventListener("drop", openDroppedFiles)
}

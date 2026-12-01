import { systemPreferences, type BrowserWindow } from "electron"

import { POPUP_MOTION_MS } from "../../shared/chrome-style"

const timers = new WeakMap<BrowserWindow, ReturnType<typeof setTimeout>>()
const closing = new WeakSet<BrowserWindow>()
const waitingForLoad = new WeakSet<BrowserWindow>()

/** Fade native popup windows without interrupting an animation already in progress. */
const animate = (win: BrowserWindow, target: number, done?: () => void): void => {
    const previous = timers.get(win)
    if (previous) clearTimeout(previous)
    if (win.isDestroyed()) return
    if (
        process.platform === "linux" ||
        systemPreferences.getAnimationSettings().prefersReducedMotion
    ) {
        if (process.platform !== "linux") win.setOpacity(target)
        done?.()
        return
    }
    const start = win.getOpacity()
    const started = Date.now()
    const tick = (): void => {
        if (win.isDestroyed()) return
        const progress = Math.min(1, (Date.now() - started) / POPUP_MOTION_MS)
        const eased = progress * progress * (3 - 2 * progress)
        win.setOpacity(start + (target - start) * eased)
        if (progress === 1) {
            timers.delete(win)
            done?.()
        } else {
            timers.set(win, setTimeout(tick, 16))
        }
    }
    tick()
}

export const showPopup = (win: BrowserWindow, inactive = false): void => {
    if (win.isDestroyed()) return
    const previous = timers.get(win)
    if (previous) {
        clearTimeout(previous)
        timers.delete(win)
    }
    closing.delete(win)
    if (!win.isVisible() && process.platform !== "linux") win.setOpacity(0)
    win.setIgnoreMouseEvents(false)
    if (inactive) win.showInactive()
    else win.show()
    if (win.webContents.isLoading()) {
        if (!waitingForLoad.has(win)) {
            waitingForLoad.add(win)
            win.webContents.once("did-finish-load", () => {
                waitingForLoad.delete(win)
                if (!win.isDestroyed() && win.isVisible() && !closing.has(win)) animate(win, 1)
            })
        }
    } else {
        animate(win, 1)
    }
}

export const dismissPopup = (win: BrowserWindow, destroy = true): void => {
    if (win.isDestroyed()) return
    closing.add(win)
    win.setIgnoreMouseEvents(true)
    animate(win, 0, () => {
        if (win.isDestroyed()) return
        if (destroy) win.destroy()
        else win.hide()
    })
}

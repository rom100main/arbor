import type { MenuItemConstructorOptions } from "electron"

import type { DomainState } from "../state/state"
import type { MenuAction, MenuModel } from "./host"

export const menuModel = (state: DomainState): MenuModel => ({
    containerNames: state.containers.map((container) => container.name),
    // The last tab of the last container cannot close.
    canCloseTab: !(state.containers.length === 1 && state.tabs.size === 1),
    canReopenTab: state.closeHistory.length > 0,
    canGoBack: false,
    canGoForward: false,
})

export const sameMenuModel = (a: MenuModel, b: MenuModel): boolean =>
    a.canCloseTab === b.canCloseTab &&
    a.canReopenTab === b.canReopenTab &&
    a.canGoBack === b.canGoBack &&
    a.canGoForward === b.canGoForward &&
    a.containerNames.length === b.containerNames.length &&
    a.containerNames.every((name, index) => name === b.containerNames[index])

/** The application menu for `model`. */
export const menuTemplate = (
    model: MenuModel,
    run: (action: MenuAction) => void,
): MenuItemConstructorOptions[] => {
    const item = (
        label: string,
        accelerator: string,
        action: MenuAction,
        enabled = true,
    ): MenuItemConstructorOptions => ({ label, accelerator, enabled, click: () => run(action) })

    const containerItems = Array.from({ length: 9 }, (_, index) =>
        item(
            model.containerNames[index] ?? `Container ${index + 1}`,
            `CmdOrCtrl+${index + 1}`,
            { kind: "switchContainer", index },
            index < model.containerNames.length,
        ),
    )

    return [
        ...(process.platform === "darwin" ? [{ role: "appMenu" as const }] : []),
        {
            label: "File",
            submenu: [
                item("New Tab", "CmdOrCtrl+T", { kind: "newTab" }),
                item("New Container", "CmdOrCtrl+Shift+A", { kind: "newContainer" }),
                item("Settings", "CmdOrCtrl+,", { kind: "openSettings" }),
                item("Focus Address Bar", "CmdOrCtrl+L", { kind: "focusAddressBar" }),
                item("Focus Tab Tree", "CmdOrCtrl+0", { kind: "focusTabTree" }),
                { type: "separator" },
                item("Close Tab", "CmdOrCtrl+W", { kind: "closeTab" }, model.canCloseTab),
                item("Hibernate Tab", "CmdOrCtrl+Shift+H", { kind: "hibernateTab" }),
                item(
                    "Reopen Closed Tab",
                    "CmdOrCtrl+Shift+T",
                    { kind: "reopenTab" },
                    model.canReopenTab,
                ),
                { type: "separator" },
                item("Next Tab", "Ctrl+Tab", { kind: "stepTab", delta: 1 }),
                item("Previous Tab", "Ctrl+Shift+Tab", { kind: "stepTab", delta: -1 }),
                { type: "separator" },
                item("Move Tab Up", "CmdOrCtrl+Shift+Up", { kind: "moveTab", direction: "up" }),
                item("Move Tab Down", "CmdOrCtrl+Shift+Down", {
                    kind: "moveTab",
                    direction: "down",
                }),
                item("Move Tab Left", "CmdOrCtrl+Shift+Left", {
                    kind: "moveTab",
                    direction: "left",
                }),
                item("Move Tab Right", "CmdOrCtrl+Shift+Right", {
                    kind: "moveTab",
                    direction: "right",
                }),
                { type: "separator" },
                { label: "Containers", submenu: containerItems },
            ],
        },
        { role: "editMenu" },
        {
            label: "Favorites",
            submenu: [
                item("Add or Edit Favorite", "CmdOrCtrl+D", { kind: "favoriteTab" }),
                item("Show Favorites", "CmdOrCtrl+Shift+B", { kind: "toggleFavorites" }),
            ],
        },
        {
            label: "View",
            submenu: [
                item("Find in Page", "CmdOrCtrl+F", { kind: "findInPage" }),
                item("Zoom In", "CmdOrCtrl+Plus", { kind: "zoom", direction: 1 }),
                item("Zoom Out", "CmdOrCtrl+-", { kind: "zoom", direction: -1 }),
                item("Reset Zoom", "CmdOrCtrl+Shift+0", { kind: "zoom", direction: 0 }),
                item("Show Downloads", "CmdOrCtrl+J", { kind: "toggleDownloads" }),
                item("Show Extensions", "CmdOrCtrl+Shift+E", { kind: "toggleExtensions" }),
                item("Toggle Sidebar", "CmdOrCtrl+Shift+L", { kind: "toggleSidebar" }),
                item("Toggle URL Bar", "CmdOrCtrl+Shift+U", { kind: "toggleUrlBar" }),
                { type: "separator" },
                item("Reload Page", "CmdOrCtrl+R", { kind: "history", step: "reload" }),
                { type: "separator" },
                { role: "toggleDevTools" },
            ],
        },
        {
            label: "History",
            submenu: [
                item("Show History", process.platform === "darwin" ? "Cmd+Y" : "Ctrl+H", {
                    kind: "openHistory",
                }),
                { type: "separator" },
                item(
                    "Back History",
                    "CmdOrCtrl+{",
                    { kind: "navigationList", direction: "back" },
                    model.canGoBack,
                ),
                item(
                    "Forward History",
                    "CmdOrCtrl+}",
                    { kind: "navigationList", direction: "forward" },
                    model.canGoForward,
                ),
                item("Back", "CmdOrCtrl+[", { kind: "history", step: "back" }, model.canGoBack),
                item(
                    "Forward",
                    "CmdOrCtrl+]",
                    { kind: "history", step: "forward" },
                    model.canGoForward,
                ),
            ],
        },
        { role: "windowMenu" },
    ]
}

/**
 * The channel name of every Arbor IPC message, one table per direction.
 * Imports nothing: the sandboxed preload loads it at runtime, and can only load `electron`.
 * The schemas live in `contract.ts`, with the same keys.
 */

/** Renderer asks, main answers. */
export const REQUESTS = {
    getSnapshot: "arbor:get-snapshot",
    getTabMedia: "arbor:tab-media:get",
    getTabScroll: "arbor:tab-scroll:get",
    getSettings: "arbor:settings:get",
    setSettings: "arbor:settings:set",

    extensionActionInfo: "arbor:extensions:action-info",
    openExtensionActionPopup: "arbor:extensions:action-popup",

    createContainer: "arbor:container:create",
    switchContainer: "arbor:container:switch",
    renameContainer: "arbor:container:rename",
    setContainerColor: "arbor:container:set-color",
    setContainerIcon: "arbor:container:set-icon",
    reorderContainer: "arbor:container:reorder",

    createTab: "arbor:tab:create",
    selectTab: "arbor:tab:select",
    setCollapsed: "arbor:tab:set-collapsed",
    closeTab: "arbor:tab:close",
    renameTab: "arbor:tab:rename",
    hibernateTab: "arbor:tab:hibernate",
    hibernateContainer: "arbor:container:hibernate",
    moveTab: "arbor:tab:move",
    moveToContainer: "arbor:tab:move-to-container",
    goBack: "arbor:tab:back",
    goForward: "arbor:tab:forward",
    reload: "arbor:tab:reload",
    mediaToggleMute: "arbor:tab:media-mute",
    mediaTogglePlayback: "arbor:tab:media-playback",

    downloadsList: "arbor:downloads:list",
    downloadCancel: "arbor:downloads:cancel",
    downloadRemove: "arbor:downloads:remove",
    downloadClear: "arbor:downloads:clear",
    downloadReveal: "arbor:downloads:reveal",
    downloadOpen: "arbor:downloads:open",
    downloadsOpenFolder: "arbor:downloads:open-folder",
    extensionsOpenDevFolder: "arbor:extensions:open-dev-folder",

    historyList: "arbor:history:list",
    historyRemove: "arbor:history:remove",
    historyClearBefore: "arbor:history:clear-before",
    historyClearAfter: "arbor:history:clear-after",
    historyClearAll: "arbor:history:clear-all",

    favoritesList: "arbor:favorites:list",
    favoritesOpen: "arbor:favorites:open",
    favoritesAdd: "arbor:favorites:add",
    favoritesUpdate: "arbor:favorites:update",
    favoritesRemove: "arbor:favorites:remove",
    favoritesCreateFolder: "arbor:favorites:create-folder",
    favoritesMove: "arbor:favorites:move",

    getUpdateStatus: "arbor:update:get-status",
    installUpdate: "arbor:update:install",

    getDefaultBrowserStatus: "arbor:browser:get-status",
    setDefaultBrowser: "arbor:browser:set-default",

    findSearch: "arbor:find:search",
    findStep: "arbor:find:step",

    zoomIn: "arbor:zoom:in",
    zoomOut: "arbor:zoom:out",
    zoomReset: "arbor:zoom:reset",
} as const

/** Renderer tells main, no answer. */
export const EVENTS = {
    omniboxUpdate: "arbor:omnibox:update",
    omniboxSetPopupHeight: "arbor:omnibox:popup-height",
    omniboxActivate: "arbor:omnibox:activate",
    omniboxMoveSelection: "arbor:omnibox:move-selection",
    omniboxActivateSelected: "arbor:omnibox:activate-selected",
    omniboxFillSelected: "arbor:omnibox:fill-selected",
    omniboxFill: "arbor:omnibox:fill",
    navigationPopupOpen: "arbor:navigation-popup:open",
    navigationPopupSelect: "arbor:navigation-popup:select",
    navigationPopupClose: "arbor:navigation-popup:close",
    openRenameModal: "arbor:rename-modal:open",
    closeRenameModal: "arbor:rename-modal:close",
    tabMenu: "arbor:tab:menu",
    containerMenu: "arbor:container:menu",
    extensionsToggle: "arbor:extensions:toggle",
    extensionsClose: "arbor:extensions:close",
    extensionsSetPopupHeight: "arbor:extensions:popup-height",
    extensionsMenu: "arbor:extensions:menu",
    downloadsToggle: "arbor:downloads:toggle",
    downloadsShow: "arbor:downloads:show",
    downloadsClose: "arbor:downloads:close",
    downloadsSetPopupHeight: "arbor:downloads:popup-height",
    favoritesToggle: "arbor:favorites:toggle",
    favoritesClose: "arbor:favorites:close",
    favoritesSetPopupHeight: "arbor:favorites:popup-height",
    permissionRespond: "arbor:permission:respond",
    shellFocusOmnibox: "arbor:shell:focus-omnibox",
    shellRaise: "arbor:shell:raise",
    titlebarReveal: "arbor:titlebar:reveal",
    findClose: "arbor:find:close",
} as const

/** Main tells renderers. The preload exposes each as `on<Key>`. */
export const PUSHES = {
    state: "arbor:state",
    tabMedia: "arbor:tab-media:changed",
    tabScroll: "arbor:tab-scroll:changed",
    settings: "arbor:settings:changed",
    focusOmnibox: "arbor:focus-omnibox",
    focusTabTree: "arbor:focus-tab-tree",
    favoriteTab: "arbor:favorite-tab",
    toolbarPopup: "arbor:toolbar:popup",
    toolbarShortcut: "arbor:toolbar:shortcut",
    omniboxQuery: "arbor:omnibox:query",
    omniboxMoveSelection: "arbor:omnibox:popup:move-selection",
    omniboxActivateSelected: "arbor:omnibox:popup:activate-selected",
    omniboxFillSelected: "arbor:omnibox:popup:fill-selected",
    omniboxFilled: "arbor:omnibox:filled",
    omniboxActivated: "arbor:omnibox:activated",
    navigationPopup: "arbor:navigation-popup:context",
    renameTarget: "arbor:rename:target",
    permissionRequest: "arbor:permission:request",
    shellEdge: "arbor:shell:edge",
    fullscreen: "arbor:window:fullscreen",
    confirmCloseContainer: "arbor:container:confirm-close",
    updateStatus: "arbor:update:status",
    downloads: "arbor:downloads:changed",
    history: "arbor:history:changed",
    favorites: "arbor:favorites:changed",
    favoritesContext: "arbor:favorites:context",
    openFind: "arbor:find:open",
    closeFind: "arbor:find:closed",
    zoom: "arbor:zoom:changed",
} as const

/** Private messages from tab preloads to the owning webContents. */
export const TAB_EVENTS = {
    scroll: "arbor:page:scroll",
    /** A pinch on the page: 1 zooms in, -1 zooms out. */
    zoom: "arbor:page:zoom",
} as const

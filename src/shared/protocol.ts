/**
 * Every shape that crosses between processes or onto disk, as a Schema and types derive from them.
 * The renderer and preload import from here with `import type` only: runtime values live in `constants.ts`.
 */
import { Schema } from "effect"

import { CONTAINER_ICONS } from "./constants"

export const TabId = Schema.TemplateLiteral(["tab-", Schema.String])
export type TabId = typeof TabId.Type

export const ContainerId = Schema.TemplateLiteral(["container-", Schema.String])
export type ContainerId = typeof ContainerId.Type

export const ContainerIcon = Schema.Literals(CONTAINER_ICONS)
export type ContainerIcon = typeof ContainerIcon.Type

export const ContainerMeta = Schema.Struct({
    id: ContainerId,
    name: Schema.String,
    color: Schema.String,
    icon: ContainerIcon,
    activeTabId: Schema.NullOr(TabId),
})
export type ContainerMeta = typeof ContainerMeta.Type

export const TabNode = Schema.Struct({
    id: TabId,
    containerId: ContainerId,
    parentId: Schema.NullOr(TabId),
    order: Schema.Finite,
    url: Schema.String,
    title: Schema.String,
    collapsed: Schema.Boolean,
    userLabel: Schema.NullOr(Schema.String),
    favicon: Schema.NullOr(Schema.String),
    /** No live page: the view is gone and the tab loads on activation. */
    hibernated: Schema.Boolean,
    /** Epoch ms of the last time this tab was active to ranks omnibox suggestions. */
    lastActiveAt: Schema.Finite,
})
export type TabNode = typeof TabNode.Type

/** Live media state belongs to a view and is never persisted. */
export const TabMedia = Schema.Struct({
    tabId: TabId,
    audible: Schema.Boolean,
    muted: Schema.Boolean,
    playback: Schema.NullOr(Schema.Literals(["playing", "paused"])),
})
export type TabMedia = typeof TabMedia.Type
export const TabMediaSnapshot = Schema.Array(TabMedia)
export type TabMediaSnapshot = typeof TabMediaSnapshot.Type

/** Live scroll position of a tab's page, as a percentage from 0 to 100. */
export const TabScroll = Schema.Struct({
    tabId: TabId,
    percent: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 100 })),
})
export type TabScroll = typeof TabScroll.Type
export const TabScrollSnapshot = Schema.Array(TabScroll)
export type TabScrollSnapshot = typeof TabScrollSnapshot.Type

export const ClosedSubtree = Schema.Struct({
    /** Removed tab followed by its descendants, parents before children. */
    nodes: Schema.Array(TabNode),
    containerId: ContainerId,
    parentIdBefore: Schema.NullOr(TabId),
    indexBefore: Schema.Finite,
    /** Present when the container auto-deleted after this close. */
    containerMetaBefore: Schema.NullOr(ContainerMeta),
})
export type ClosedSubtree = typeof ClosedSubtree.Type

export const ExtensionGrant = Schema.Struct({
    permissions: Schema.Array(Schema.String),
    origins: Schema.Array(Schema.String),
})
export type ExtensionGrant = typeof ExtensionGrant.Type

export const PermissionPromptKind = Schema.Literals(["install", "request"])
export type PermissionPromptKind = typeof PermissionPromptKind.Type

export const PermissionPromptRequest = Schema.Struct({
    kind: PermissionPromptKind,
    id: Schema.String,
    name: Schema.String,
    permissions: Schema.Array(Schema.String),
    origins: Schema.Array(Schema.String),
    /** `NativeImage.toDataURL()` for install prompts; request prompts use crx:// icons. */
    icon: Schema.optionalKey(Schema.NullOr(Schema.String)),
})
export type PermissionPromptRequest = typeof PermissionPromptRequest.Type

/**
 * A pinned extension's toolbar button, built from its manifest.
 *
 * Arbor assembles this itself rather than asking electron-chrome-extensions:
 * the library keeps extensions and tabs in one session,
 * and Arbor keeps them apart by design.
 */
export const PinnedActionInfo = Schema.Struct({
    extensionId: Schema.String,
    /** `action.default_title`, else the extension name. */
    title: Schema.String,
    /** Data URL for the action icon, or `null` when no icon file can be resolved. */
    iconDataUrl: Schema.NullOr(Schema.String),
    /** Absolute `chrome-extension://` popup URL, or `null` when the action has no popup. */
    popupUrl: Schema.NullOr(Schema.String),
})
export type PinnedActionInfo = typeof PinnedActionInfo.Type

/** Right-click on an extension icon: open its native menu at the cursor. */
export const ExtensionMenuRequest = Schema.Struct({
    extensionId: Schema.String,
    /** Screen coords (not viewport): what `Menu.popup` expects. */
    screenX: Schema.Finite,
    screenY: Schema.Finite,
})
export type ExtensionMenuRequest = typeof ExtensionMenuRequest.Type

/** Whether the active tab's page can step back or forward in its own history. */
export const NavigationState = Schema.Struct({
    canGoBack: Schema.Boolean,
    canGoForward: Schema.Boolean,
})
export type NavigationState = typeof NavigationState.Type

export const NavigationDirection = Schema.Literals(["back", "forward"])
export type NavigationDirection = typeof NavigationDirection.Type

export const NavigationPopup = Schema.Struct({
    tabId: TabId,
    activeIndex: Schema.Int,
    entries: Schema.Array(
        Schema.Struct({
            index: Schema.Int,
            url: Schema.String,
            title: Schema.String,
            favicon: Schema.NullOr(Schema.String),
        }),
    ),
})
export type NavigationPopup = typeof NavigationPopup.Type

export const BrowserSnapshot = Schema.Struct({
    containers: Schema.Array(ContainerMeta),
    tabs: Schema.Array(TabNode),
    activeContainerId: Schema.NullOr(ContainerId),
    activeTabId: Schema.NullOr(TabId),
    /** Back/forward availability of the active tab's live page, if it has one. */
    navigation: NavigationState,
})
export type BrowserSnapshot = typeof BrowserSnapshot.Type

export interface DisplayTab extends TabNode {
    readonly depth: number
}

export const HistoryEntryId = Schema.TemplateLiteral(["history-", Schema.String])
export type HistoryEntryId = typeof HistoryEntryId.Type

/**
 * One deduplicated visited page, across containers.
 * `containerId` is the last container the URL was visited from,
 * and is display metadata only:
 * it may dangle after the container is deleted,
 * and the entry stays valid.
 */
export const HistoryEntry = Schema.Struct({
    id: HistoryEntryId,
    url: Schema.String,
    title: Schema.String,
    favicon: Schema.NullOr(Schema.String),
    containerId: ContainerId,
    /** Epoch ms. */
    firstVisitedAt: Schema.Finite,
    /** Epoch ms. */
    lastVisitedAt: Schema.Finite,
    visitCount: Schema.Finite,
})
export type HistoryEntry = typeof HistoryEntry.Type

export const HistorySnapshot = Schema.Struct({
    /** Newest `lastVisitedAt` first. */
    entries: Schema.Array(HistoryEntry),
    /** Count before any query filter, for empty states. */
    totalCount: Schema.Finite,
})
export type HistorySnapshot = typeof HistorySnapshot.Type

export const HistoryQuery = Schema.Struct({
    query: Schema.optionalKey(Schema.String),
    containerId: Schema.optionalKey(ContainerId),
})
export type HistoryQuery = typeof HistoryQuery.Type

export const FavoriteId = Schema.TemplateLiteral(["favorite-", Schema.String])
export type FavoriteId = typeof FavoriteId.Type

export const OmniboxActivation = Schema.Union([
    Schema.Struct({ kind: Schema.Literal("go"), query: Schema.String }),
    Schema.Struct({ kind: Schema.Literal("tab"), tabId: TabId }),
    Schema.Struct({ kind: Schema.Literal("history"), entryId: HistoryEntryId }),
    Schema.Struct({ kind: Schema.Literal("favorite"), favoriteId: FavoriteId }),
])
export type OmniboxActivation = typeof OmniboxActivation.Type

export const RevealEdge = Schema.Literals(["left", "bottom", "top"])
export type RevealEdge = typeof RevealEdge.Type

/** Where the app update stands. The toolbar shows a button for `ready` and `manual`. */
export const UpdateStatus = Schema.Union([
    Schema.Struct({ kind: Schema.Literal("idle") }),
    Schema.Struct({ kind: Schema.Literal("downloading"), percent: Schema.Finite }),
    // Downloaded: one click quits, installs and relaunches.
    Schema.Struct({ kind: Schema.Literal("ready"), version: Schema.String }),
    // This build cannot install in place (unsigned macOS): the click opens the release page.
    Schema.Struct({ kind: Schema.Literal("manual"), version: Schema.String, url: Schema.String }),
])
export type UpdateStatus = typeof UpdateStatus.Type

export const DownloadId = Schema.TemplateLiteral(["download-", Schema.String])
export type DownloadId = typeof DownloadId.Type

export const DownloadState = Schema.Literals([
    "pending", // waiting for the user to pick a location
    "progressing",
    "completed",
    "cancelled",
    "interrupted",
])
export type DownloadState = typeof DownloadState.Type

export const DownloadInfo = Schema.Struct({
    id: DownloadId,
    /** Suggested name from the server, also used before a path is known. */
    filename: Schema.String,
    /** Absolute path on disk, once chosen. Null while pending. */
    savePath: Schema.NullOr(Schema.String),
    url: Schema.String,
    state: DownloadState,
    receivedBytes: Schema.Finite,
    /** 0 when the server sends no Content-Length. */
    totalBytes: Schema.Finite,
    /** Epoch ms. */
    startedAt: Schema.Finite,
    finishedAt: Schema.NullOr(Schema.Finite),
})
export type DownloadInfo = typeof DownloadInfo.Type

export const DownloadsSnapshot = Schema.Struct({
    items: Schema.Array(DownloadInfo),
    /** The folder automatic mode writes to, so the UI can show and open it. */
    folder: Schema.String,
})
export type DownloadsSnapshot = typeof DownloadsSnapshot.Type

export const RenameTarget = Schema.Union([
    Schema.Struct({ kind: Schema.Literal("container"), container: ContainerMeta }),
    Schema.Struct({ kind: Schema.Literal("tab"), tab: TabNode }),
])
export type RenameTarget = typeof RenameTarget.Type

/** Closing this tab would empty its container, which is then removed: ask before it happens. */
export const CloseContainerConfirmation = Schema.Struct({
    tabId: TabId,
    containerId: ContainerId,
    containerName: Schema.String,
})
export type CloseContainerConfirmation = typeof CloseContainerConfirmation.Type

/**
 * One node of the favorites tree:
 * `url === null` means a folder, otherwise a bookmark.
 */
export const FavoriteNode = Schema.Struct({
    id: FavoriteId,
    parentId: Schema.NullOr(FavoriteId),
    order: Schema.Finite,
    name: Schema.String,
    url: Schema.NullOr(Schema.String),
    favicon: Schema.NullOr(Schema.String),
})
export type FavoriteNode = typeof FavoriteNode.Type

export const FavoritesSnapshot = Schema.Struct({
    nodes: Schema.Array(FavoriteNode),
})
export type FavoritesSnapshot = typeof FavoritesSnapshot.Type

export const FavoritesMode = Schema.Literals(["add", "list"])
export type FavoritesMode = typeof FavoritesMode.Type

export const FavoritesContext = Schema.Struct({
    mode: FavoritesMode,
    favoriteId: Schema.NullOr(FavoriteId),
})
export type FavoritesContext = typeof FavoritesContext.Type

/** Where a popup hangs from, in window coordinates: its left edge, top and width. */
export const Anchor = Schema.Struct({
    x: Schema.Finite,
    y: Schema.Finite,
    width: Schema.Finite,
    height: Schema.optionalKey(Schema.Finite),
    below: Schema.optionalKey(Schema.Boolean),
})
export type Anchor = typeof Anchor.Type

/** What find-in-page matches: the text plus how it is matched. */
export const FindQuery = Schema.Struct({
    query: Schema.String,
    caseSensitive: Schema.Boolean,
    wholeWord: Schema.Boolean,
    regex: Schema.Boolean,
})
export type FindQuery = typeof FindQuery.Type

/** What find-in-page answers with: match counts plus a regex error, if any. */
export const FindStatus = Schema.Struct({
    /** Total number of matches highlighted in the page. */
    total: Schema.Finite,
    /** Zero-based index of the active match (`-1` when there is none). */
    activeIndex: Schema.Finite,
    /** The regex error message; `null` when the pattern compiled. */
    error: Schema.NullOr(Schema.String),
})
export type FindStatus = typeof FindStatus.Type

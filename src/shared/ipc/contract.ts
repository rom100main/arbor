/**
 * What each Arbor IPC channel carries: a schema for the payload, and for requests the success and the error.
 * Main imports it at runtime to check and encode. Preload and renderer use `import type` only.
 * Keys match `channels.ts` one for one, or this file does not compile.
 */
import { Predicate, Schema } from "effect"

import {
    DefaultBrowserFailed,
    EmptyContainer,
    InvalidMove,
    LastTab,
    NoActionPopup,
    NoContainer,
    SettingsRejected,
    UnknownContainer,
    UnknownTab,
} from "../errors"
import {
    Anchor,
    BrowserSnapshot,
    CloseContainerConfirmation,
    ContainerIcon,
    ContainerId,
    DownloadId,
    DownloadsSnapshot,
    ExtensionMenuRequest,
    FavoriteId,
    FavoritesContext,
    FavoritesMode,
    FavoritesSnapshot,
    FindQuery,
    FindStatus,
    HistoryEntryId,
    HistoryQuery,
    HistorySnapshot,
    NavigationDirection,
    NavigationPopup,
    OmniboxActivation,
    PermissionPromptRequest,
    PinnedActionInfo,
    RenameTarget,
    RevealEdge,
    TabId,
    TabMediaSnapshot,
    TabScroll,
    TabScrollSnapshot,
    UpdateStatus,
} from "../protocol"
import { Settings, type SettingsPatch } from "../settings-schema"
import type { EVENTS, PUSHES, REQUESTS } from "./channels"

type Codec = Schema.Codec<unknown, unknown>

export interface RequestDef<
    P extends Codec = Codec,
    S extends Codec = Codec,
    E extends Codec = Codec,
> {
    readonly payload: P
    readonly success: S
    readonly error: E
}

export interface EventDef<P extends Codec = Codec> {
    readonly payload: P
}

export interface PushDef<V extends Codec = Codec> {
    readonly value: V
}

/** The schema under `key` in `def`, or `fallback` when `def` leaves it out. */
type Field<Def, Key extends string, Fallback> = Def extends {
    readonly [K in Key]: infer S extends Codec
}
    ? S
    : Fallback

interface RequestSpec {
    readonly payload?: Codec
    readonly success?: Codec
    readonly error?: Codec
}

/** Left out, `payload` and `success` are void and `error` is never. */
export function request<const Spec extends RequestSpec>(
    spec: Spec,
): RequestDef<
    Field<Spec, "payload", Schema.Void>,
    Field<Spec, "success", Schema.Void>,
    Field<Spec, "error", Schema.Never>
>
export function request(spec: RequestSpec): RequestDef {
    return {
        payload: spec.payload ?? Schema.Void,
        success: spec.success ?? Schema.Void,
        error: spec.error ?? Schema.Never,
    }
}

export function event(): EventDef<Schema.Void>
export function event<P extends Codec>(payload: P): EventDef<P>
export function event(payload: Codec = Schema.Void): EventDef {
    return { payload }
}

export function push(): PushDef<Schema.Void>
export function push<V extends Codec>(value: V): PushDef<V>
export function push(value: Codec = Schema.Void): PushDef {
    return { value }
}

const Delta = Schema.Literals([1, -1])

/** Only checks for an object: the settings store decodes the fields, and says why it refuses one. */
const SettingsInput = Schema.declare((input: unknown): input is SettingsPatch =>
    Predicate.isObject(input),
)

export const Requests = {
    getSnapshot: request({ success: BrowserSnapshot }),
    getTabMedia: request({ success: TabMediaSnapshot }),
    getTabScroll: request({ success: TabScrollSnapshot }),
    getSettings: request({ success: Settings }),
    setSettings: request({ payload: SettingsInput, success: Settings, error: SettingsRejected }),

    // The toolbar reads action metadata straight from the extension's manifest:
    // electron-chrome-extensions cannot serve it,
    // because it keeps extensions and tabs in one session and Arbor does not.
    extensionActionInfo: request({
        payload: Schema.Struct({ extensionId: Schema.String }),
        success: PinnedActionInfo,
    }),
    // Main reads the popup URL from the manifest: the renderer only names the extension.
    openExtensionActionPopup: request({
        payload: Schema.Struct({ extensionId: Schema.String, anchor: Schema.NullOr(Anchor) }),
        error: NoActionPopup,
    }),

    createContainer: request({
        payload: Schema.Struct({
            name: Schema.optionalKey(Schema.String),
            color: Schema.optionalKey(Schema.String),
        }),
        success: ContainerId,
        error: Schema.Union([UnknownContainer, NoContainer]),
    }),
    switchContainer: request({
        payload: Schema.Struct({ containerId: ContainerId }),
        error: Schema.Union([UnknownContainer, EmptyContainer]),
    }),
    renameContainer: request({
        payload: Schema.Struct({ containerId: ContainerId, name: Schema.String }),
        error: UnknownContainer,
    }),
    setContainerColor: request({
        payload: Schema.Struct({ containerId: ContainerId, color: Schema.String }),
        error: UnknownContainer,
    }),
    setContainerIcon: request({
        payload: Schema.Struct({ containerId: ContainerId, icon: ContainerIcon }),
        error: UnknownContainer,
    }),
    reorderContainer: request({
        payload: Schema.Struct({ containerId: ContainerId, toIndex: Schema.Int }),
        error: UnknownContainer,
    }),

    createTab: request({
        payload: Schema.Struct({ url: Schema.optionalKey(Schema.String) }),
        success: TabId,
        error: Schema.Union([UnknownContainer, NoContainer]),
    }),
    selectTab: request({ payload: Schema.Struct({ tabId: TabId }), error: UnknownTab }),
    mediaToggleMute: request({ payload: Schema.Struct({ tabId: TabId }) }),
    mediaTogglePlayback: request({ payload: Schema.Struct({ tabId: TabId }) }),
    setCollapsed: request({
        payload: Schema.Struct({ tabId: TabId, collapsed: Schema.Boolean }),
        error: UnknownTab,
    }),
    closeTab: request({
        payload: Schema.Struct({
            tabId: TabId,
            /** Set once the user accepted the close-container confirmation. */
            confirmed: Schema.optionalKey(Schema.Boolean),
        }),
        error: Schema.Union([UnknownTab, UnknownContainer, LastTab]),
    }),
    renameTab: request({
        payload: Schema.Struct({ tabId: TabId, label: Schema.NullOr(Schema.String) }),
        error: UnknownTab,
    }),
    hibernateTab: request({
        payload: Schema.Struct({ tabId: TabId }),
        error: UnknownTab,
    }),
    hibernateContainer: request({
        payload: Schema.Struct({ containerId: ContainerId }),
        error: UnknownContainer,
    }),
    moveTab: request({
        payload: Schema.Struct({
            tabId: TabId,
            parentId: Schema.NullOr(TabId),
            index: Schema.Int,
        }),
        error: Schema.Union([UnknownTab, InvalidMove]),
    }),
    moveToContainer: request({
        payload: Schema.Struct({ tabId: TabId, containerId: ContainerId }),
        error: Schema.Union([UnknownTab, UnknownContainer]),
    }),
    // `background` opens the destination in a new child tab instead (middle click).
    goBack: request({
        payload: Schema.Struct({ tabId: TabId, background: Schema.optionalKey(Schema.Boolean) }),
    }),
    goForward: request({
        payload: Schema.Struct({ tabId: TabId, background: Schema.optionalKey(Schema.Boolean) }),
    }),
    reload: request({ payload: Schema.Struct({ tabId: TabId }) }),

    // No error schema: an unknown or already-settled id is a no-op, not an IPC failure.
    downloadsList: request({ success: DownloadsSnapshot }),
    downloadCancel: request({ payload: Schema.Struct({ id: DownloadId }) }),
    downloadRemove: request({ payload: Schema.Struct({ id: DownloadId }) }),
    downloadClear: request({}),
    downloadReveal: request({ payload: Schema.Struct({ id: DownloadId }) }),
    downloadOpen: request({ payload: Schema.Struct({ id: DownloadId }) }),
    downloadsOpenFolder: request({}),
    extensionsOpenDevFolder: request({}),

    historyList: request({ payload: HistoryQuery, success: HistorySnapshot }),
    historyRemove: request({
        payload: Schema.Struct({ ids: Schema.Array(HistoryEntryId) }),
    }),
    historyClearBefore: request({ payload: Schema.Struct({ cutoff: Schema.Finite }) }),
    historyClearAfter: request({ payload: Schema.Struct({ cutoff: Schema.Finite }) }),
    historyClearAll: request({}),

    favoritesList: request({ success: FavoritesSnapshot }),
    favoritesOpen: request({
        payload: Schema.Struct({ url: Schema.String, newTab: Schema.Boolean }),
    }),
    favoritesAdd: request({
        payload: Schema.Struct({
            name: Schema.String,
            url: Schema.String,
            favicon: Schema.optionalKey(Schema.NullOr(Schema.String)),
            parentId: Schema.NullOr(FavoriteId),
        }),
        success: FavoriteId,
    }),
    favoritesUpdate: request({
        payload: Schema.Struct({
            id: FavoriteId,
            name: Schema.optionalKey(Schema.String),
            url: Schema.optionalKey(Schema.String),
            favicon: Schema.optionalKey(Schema.NullOr(Schema.String)),
        }),
    }),
    favoritesRemove: request({ payload: Schema.Struct({ id: FavoriteId }) }),
    favoritesCreateFolder: request({
        payload: Schema.Struct({ name: Schema.String, parentId: Schema.NullOr(FavoriteId) }),
        success: FavoriteId,
    }),
    favoritesMove: request({
        payload: Schema.Struct({
            id: FavoriteId,
            parentId: Schema.NullOr(FavoriteId),
            index: Schema.Int,
        }),
    }),

    getUpdateStatus: request({ success: UpdateStatus }),
    installUpdate: request({}),

    getDefaultBrowserStatus: request({
        success: Schema.Struct({
            isDefault: Schema.Boolean,
            platform: Schema.String,
        }),
    }),
    setDefaultBrowser: request({
        success: Schema.Struct({
            isDefault: Schema.Boolean,
            platform: Schema.String,
        }),
        error: DefaultBrowserFailed,
    }),

    findSearch: request({ payload: FindQuery, success: FindStatus }),
    findStep: request({
        payload: Schema.Struct({ forward: Schema.Boolean }),
        success: FindStatus,
    }),

    // The zoom popup's buttons: the new zoom percent arrives on the `zoom` push.
    zoomIn: request({}),
    zoomOut: request({}),
    zoomReset: request({}),
} satisfies { readonly [K in keyof typeof REQUESTS]: RequestDef }

export const Events = {
    omniboxUpdate: event(Schema.Struct({ query: Schema.String, rect: Schema.NullOr(Anchor) })),
    omniboxSetPopupHeight: event(Schema.Finite),
    omniboxActivate: event(OmniboxActivation),
    omniboxMoveSelection: event(Delta),
    omniboxActivateSelected: event(),
    omniboxFillSelected: event(),
    // The popup answers with the URL of the suggestion it has selected.
    omniboxFill: event(Schema.String),
    navigationPopupOpen: event(
        Schema.Struct({ tabId: TabId, direction: NavigationDirection, anchor: Anchor }),
    ),
    navigationPopupSelect: event(
        Schema.Struct({
            tabId: TabId,
            activeIndex: Schema.Int,
            index: Schema.Int,
            url: Schema.String,
        }),
    ),
    navigationPopupClose: event(),
    // Ids, not objects: main reads the current name and color from the store.
    openRenameModal: event(
        Schema.Union([
            Schema.Struct({ kind: Schema.Literal("container"), containerId: ContainerId }),
            Schema.Struct({ kind: Schema.Literal("tab"), tabId: TabId }),
        ]),
    ),
    closeRenameModal: event(),
    // Right-click in the shell: main pops the OS menu at the cursor.
    // `x`/`y` are window coordinates (the shell covers the whole window).
    tabMenu: event(Schema.Struct({ tabId: TabId, x: Schema.Finite, y: Schema.Finite })),
    containerMenu: event(
        Schema.Struct({ containerId: ContainerId, x: Schema.Finite, y: Schema.Finite }),
    ),
    extensionsToggle: event(Anchor),
    extensionsClose: event(),
    extensionsSetPopupHeight: event(Schema.Finite),
    extensionsMenu: event(ExtensionMenuRequest),
    downloadsToggle: event(Anchor),
    downloadsShow: event(Anchor),
    downloadsClose: event(),
    downloadsSetPopupHeight: event(Schema.Finite),
    favoritesToggle: event(
        Schema.Struct({
            anchor: Anchor,
            mode: FavoritesMode,
            favoriteId: Schema.NullOr(FavoriteId),
        }),
    ),
    favoritesClose: event(),
    favoritesSetPopupHeight: event(Schema.Finite),
    permissionRespond: event(Schema.Boolean),
    // A page asks for the shell's URL bar focus (the new-tab page, without a search bar).
    shellFocusOmnibox: event(),
    // A revealed bar floats over the page, so the shell rises above it for as long as one is out.
    shellRaise: event(Schema.Boolean),
    // The native window buttons (traffic lights / window controls) follow the title bar.
    titlebarReveal: event(Schema.Boolean),
    // The find bar closed from the renderer: clear highlights and hide it.
    findClose: event(),
} satisfies { readonly [K in keyof typeof EVENTS]: EventDef }

export const Pushes = {
    state: push(BrowserSnapshot),
    tabMedia: push(TabMediaSnapshot),
    tabScroll: push(TabScroll),
    settings: push(Settings),
    focusOmnibox: push(),
    focusTabTree: push(),
    favoriteTab: push(),
    toolbarPopup: push(Schema.Boolean),
    toolbarShortcut: push(
        Schema.Literals(["downloads", "extensions", "favorites", "backHistory", "forwardHistory"]),
    ),
    omniboxQuery: push(Schema.String),
    omniboxMoveSelection: push(Delta),
    omniboxActivateSelected: push(),
    omniboxFillSelected: push(),
    omniboxFilled: push(Schema.String),
    omniboxActivated: push(),
    navigationPopup: push(NavigationPopup),
    renameTarget: push(RenameTarget),
    permissionRequest: push(PermissionPromptRequest),
    shellEdge: push(RevealEdge),
    fullscreen: push(Schema.Boolean),
    confirmCloseContainer: push(CloseContainerConfirmation),
    updateStatus: push(UpdateStatus),
    downloads: push(DownloadsSnapshot),
    history: push(HistorySnapshot),
    favorites: push(FavoritesSnapshot),
    favoritesContext: push(FavoritesContext),
    // Ctrl/Cmd+F: the find bar asks the renderer to focus its input.
    openFind: push(),
    // The find bar closed (Esc, close button, or tab switch): stop searching while hidden.
    closeFind: push(),
    // The active tab's zoom, as a percent: pushed on every change and tab switch.
    zoom: push(Schema.Number),
} satisfies { readonly [K in keyof typeof PUSHES]: PushDef }

export type RequestKey = keyof typeof Requests
export type EventKey = keyof typeof Events
export type PushKey = keyof typeof Pushes

/**
 * A request's answer, as it crosses the wire.
 * An expected failure is `ok: false`, never a rejection. A request that cannot fail is always `ok: true`.
 * A rejected promise means a bug: a bad payload or a handler defect, logged in main.
 */
export type Reply<D extends RequestDef> =
    | { readonly ok: true; readonly value: D["success"]["Encoded"] }
    | ([D["error"]["Type"]] extends [never]
          ? never
          : { readonly ok: false; readonly error: D["error"]["Encoded"] })

type Call<P, R> = [P] extends [void] ? () => R : (payload: P) => R

/** `window.arbor`: one method per request and event, one `on<Key>` per push. */
export type ArborApi = {
    readonly [K in RequestKey]: Call<
        (typeof Requests)[K]["payload"]["Encoded"],
        Promise<Reply<(typeof Requests)[K]>>
    >
} & {
    readonly [K in EventKey]: Call<(typeof Events)[K]["payload"]["Encoded"], void>
} & {
    readonly [K in PushKey as `on${Capitalize<K>}`]: (
        callback: (value: (typeof Pushes)[K]["value"]["Encoded"]) => void,
    ) => () => void
}

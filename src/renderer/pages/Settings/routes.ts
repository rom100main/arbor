export type SettingsRoute =
    | "general"
    | "search"
    | "newtab"
    | "shortcuts"
    | "downloads"
    | "history"
    | "adblocking"
    | "extensions"
    | "appearance"
    | "performance"

const SETTINGS_ROUTES: Record<string, SettingsRoute> = {
    "/general": "general",
    "/search": "search",
    "/newtab": "newtab",
    "/shortcuts": "shortcuts",
    "/downloads": "downloads",
    "/history": "history",
    "/adblocking": "adblocking",
    "/extensions": "extensions",
    "/appearance": "appearance",
    "/performance": "performance",
}

export const settingsRoute = (url: string): SettingsRoute => {
    try {
        return SETTINGS_ROUTES[new URL(url).pathname] ?? "search"
    } catch {
        return "search"
    }
}

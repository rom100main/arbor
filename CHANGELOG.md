# Changelog

All notable changes will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.2.0] - 2026-12-22

### Added

- Child tab counter on parent tabs in the sidebar (also visible in compact mode), customizable in Appearance settings
- Collapsed tabs always show their expand chevron over a darkened favicon

### Fixed

- Tab URLs stay in sync across redirects, embedded iframes, and hibernation
- The URL bar updates even when the shell window is not focused
- Find-in-page highlights are reliably cleared when switching or closing tabs

## [1.1.1] - 2026-12-13

### Fixed

- Google and Cloudflare captchas now resolve instead of looping forever
- Ad blocking no longer breaks Cloudflare's challenge pages
- Ad blocking rules aimed at a specific site now also cover the images, scripts and frames that site loads, and the per-site disable list applies to them too
- Sign in with Google and other popup logins open in a real popup window, so the flow completes and the tab you started from is signed in
- The User-Agent is now the same everywhere, background workers and popups included, with the Electron token gone and the Chrome version in Chrome's own reduced format, so sites no longer flag the browser
- Tabs opened in the background now load properly instead of at zero size
- Checking whether a tab is playing media no longer counts as a click on the page

## [1.1.0] - 2026-12-11

### Added

- `chrome.proxy` support, so VPN extensions can route the browser through a proxy
- `chrome.webRequest.onAuthRequired`, so extensions can answer their proxy's authentication challenge instead of every tunneled request failing with 407
- ArrowRight in the url bar fills the selected suggestion's URL into the bar, ready to edit
- Enter on the current page's URL reloads it

### Fixed

- Extension toolbar icons set with an absolute `chrome-extension://` URL
- `chrome.permissions.contains` answering both the callback and the promise call style
- Match patterns: `ws` and `wss` schemes are parsed, and a trailing wildcard path is covered by the pattern it belongs to
- The Arbor token is removed from the User-Agent of every session, including the shell and extension popups, so sites no longer flag the browser

## [1.0.0] - 2026-12-03

### Added

- Zoom in, out and reset on pages
- Auto hibernate setting to unload inactive tabs and save memory
- Open local files in Arbor: drag and drop into the app, all file types Arbor can open are registered with the OS, and HTML files open by default in Arbor when it is set as the default browser
- Extensions list popup openable via shortcut, navigable with the arrow keys, and resized when there are too many extensions
- New shortcuts: toggle the popup, hibernate, close the popup with Escape, and move tabs and favorites
- Shortcuts list page in settings
- Mute and pause buttons on tabs
- Right click on the back and forward buttons opens a popup with the session history
- Tab scroll indicator on tabs in the sidebar tab tree, customizable in settings
- Full url displayed greyed out in the omnibox
- Downloads popup opens when a download starts
- Opening a new tab focuses the search bar or the url bar

### Changed

- Redesign of the app
- Settings pages reorganized
- Arrow key navigation unified across lists and trees, always cycling
- Old closed containers are automatically deleted at launch

### Fixed

- Settings search: removed the filter and not miss trigger errors the search logic

## [0.5.2] - 2026-11-29

### Fixed

- Extension action popups now size to their content, up to Chrome's 800x600 maximum, instead of staying a fixed 360x480
- New tab background images were saved as PNG instead of AVIF, Chromium cannot produce AVIF from a canvas, now encoded as WebP instead
- Danger buttons now have a fully danger-colored hover state

## [0.5.1] - 2026-11-26

### Fixed

- Links opened with Arbor when set as the default browser now open in a tab instead of being ignored, reusing the new tab page when it is active
- Corrected find bar popup styling

## [0.5.0] - 2026-11-23

### Added

- Star button in the url bar to bookmark the current page
- Toolbar bookmark button opens the favorites popup, where favorites can be browsed and organized into folders
- Omnibox suggests favorites
- New tab page with a search bar using the same suggestions as the url bar, and a Customize button that opens its settings
- New Tab settings: background follows the theme, a custom color, or a custom image, and the search bar can be shown or hidden
- Favorites in the protected New Tab folder are shown on the new tab page
- Make Arbor the default browser for http and https links from the new General settings page, Arbor is now registered with the OS for those schemes

### Changed

- New tabs now open the new tab page instead of a blank page

### Fixed

- Favicons disappearing when navigating within a site that reuses the same favicon
- Back and forward buttons greyed out when unavailable
- Tabs could not be collapsed when the active tab was in their subtree
- Closing or hibernating a tab could leave a hibernated fallback tab unloaded, the fallback now loads when activated
- New tabs were displayed as `about:blank` instead of "New tab" in the tab tree

## [0.4.0] - 2026-11-18

### Added

- Find in page with Cmd/Ctrl+F: match count, previous/next, case-sensitive, whole-word and regex options
- Hibernate tabs and containers from the right-click menu to unload pages and save memory, hibernated tabs stay in the tree and reload when activated
- Tabs not loaded are greyed out in the tab tree
- Confirmation popup when closing a container's last tab

### Changed

- In fullscreen the tab tree and url bar are hidden and float over the page on edge hover, so the page gets the whole window

### Fixed

- History entries show the container they were last visited from

## [0.3.0] - 2026-11-16

### Added

- Ad and tracker blocking, powered by Ghostery
- Ad blocking section in Settings, to turn protection on or off
- Per-site disable list in Ad blocking Settings, with `*` wildcard matching

### Fixed

- Pages flagged as insecure due to the browser User-Agent

## [0.2.0] - 2026-11-14

### Added

- Extensions page in settings, with a shortcut to the Chrome Web Store and to the `dev-extensions` folder
- Dev extensions now work in the released app: drop an unpacked extension folder into `dev-extensions` and approve it on startup
- Omnibox host emphasis: scheme, port, path, query and fragment are greyed out, the host stays full-strength
- Six new icons for containers and tabs: photo, folder, link, desktop, clock and sun
- Branded macOS DMG installer background matching the app icon, with drag-to-Applications instructions

### Changed

- Windows always open maximized
- Settings text is larger and easier to read
- Rename popup revamped: larger input, colors and icons, and buttons

### Fixed

- Omnibox URL empty at launch and when switching tabs
- Extension MV3 workers failing to start, extension popups not waking the worker or not seeing tabs from container sessions, and frozen `chrome` globals breaking polyfills and lazy APIs
- Extension storage losing chunked values on reload, due to missing quota fallbacks

## [0.1.0] - 2026-11-12

### Added

- Tab trees: any tab you open from another tab becomes its child, so related pages stay grouped together
- Containers: one isolated session per Container, with its own cookies, storage and cache
- Close history: closed tabs with their subtrees can be reopened, most recent first
- Omnibox with address, search and history suggestions
- Chrome extensions support, installable from the Chrome Web Store, can pinned extension buttons and per-extension consent
- Downloads with list, progress and history
- Internal `arbor://` pages, including settings and a history page
- Browsing history: visited pages are recorded and shown with search, container filter, bulk and time-based delete. In settings can disable saving or auto-delete visits after 30 days / 90 days / 1 year
- Hidden OS title bar: no native title bar. A custom title bar is revealed on top-edge hover, like the toolbar, with the native window buttons appearing while it is out
- In-app updates from GitHub Releases
- Packaged builds for macOS arm64, Windows x64/arm64 and Linux
- CI and Release workflows, and license compliance checks

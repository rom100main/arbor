import { describe, expect, it } from "vite-plus/test"

import {
    decodeProxyConfig,
    proxyRulesString,
    toElectronProxyConfig,
} from "../../src/main/extension/proxy"

describe("decodeProxyConfig", () => {
    it("decodes the Proton VPN config", () => {
        expect(
            decodeProxyConfig({
                mode: "fixed_servers",
                rules: {
                    singleProxy: { scheme: "https", host: "10.8.0.1", port: 443 },
                    bypassList: ["localhost", "<local>"],
                },
            }),
        ).not.toBeNull()
    })

    it("rejects what Chrome rejects", () => {
        expect(decodeProxyConfig(null)).toBeNull()
        expect(decodeProxyConfig({ mode: "nope" })).toBeNull()
        expect(decodeProxyConfig({ mode: "direct", rules: { singleProxy: {} } })).toBeNull()
        expect(
            decodeProxyConfig({
                mode: "fixed_servers",
                rules: { singleProxy: { scheme: "socks", host: "a", port: 1 } },
            }),
        ).toBeNull()
        expect(
            decodeProxyConfig({
                mode: "fixed_servers",
                rules: { singleProxy: { host: "a", port: "1" } },
            }),
        ).toBeNull()
    })

    it("ignores fields Chrome ignores", () => {
        expect(decodeProxyConfig({ mode: "direct", extra: true })).not.toBeNull()
        expect(
            decodeProxyConfig({
                mode: "fixed_servers",
                rules: { singleProxy: { host: "a", port: 1, unknown: 2 } },
            }),
        ).not.toBeNull()
    })
})

describe("proxyRulesString", () => {
    it("single proxy object with scheme and port", () => {
        expect(
            proxyRulesString({ singleProxy: { scheme: "socks5", host: "127.0.0.1", port: 1080 } }),
        ).toBe("socks5://127.0.0.1:1080")
    })

    it("single proxy as string", () => {
        expect(proxyRulesString({ singleProxy: "localhost:8080" })).toBe("localhost:8080")
    })

    it("proxy list becomes a fallback list", () => {
        expect(
            proxyRulesString({
                proxyList: [
                    { host: "a", port: 1 },
                    { host: "b", port: 2 },
                ],
            }),
        ).toBe("a:1,b:2")
    })

    it("per-scheme rules", () => {
        expect(
            proxyRulesString({
                http: { host: "proxy", port: 80 },
                https: { host: "proxy", port: 443 },
            }),
        ).toBe("http=proxy:80;https=proxy:443")
    })

    it("null without usable servers", () => {
        expect(proxyRulesString({})).toBeNull()
        expect(proxyRulesString({ singleProxy: { host: "" } })).toBeNull()
    })
})

describe("toElectronProxyConfig", () => {
    it("direct, system and auto_detect pass through", () => {
        expect(toElectronProxyConfig({ mode: "direct" })).toEqual({ mode: "direct" })
        expect(toElectronProxyConfig({ mode: "system" })).toEqual({ mode: "system" })
        expect(toElectronProxyConfig({ mode: "auto_detect" })).toEqual({ mode: "auto_detect" })
    })

    it("fixed_servers with singleProxy and bypassList (Proton VPN shape)", () => {
        expect(
            toElectronProxyConfig({
                mode: "fixed_servers",
                rules: {
                    singleProxy: { scheme: "https", host: "10.8.0.1", port: 443 },
                    bypassList: ["localhost", "<local>"],
                },
            }),
        ).toEqual({
            mode: "fixed_servers",
            proxyRules: "https://10.8.0.1:443",
            proxyBypassRules: "localhost,<local>",
        })
    })

    it("pac_script from url", () => {
        expect(
            toElectronProxyConfig({
                mode: "pac_script",
                pacScript: { url: "https://example.com/proxy.pac" },
            }),
        ).toEqual({ mode: "pac_script", pacScript: "https://example.com/proxy.pac" })
    })

    it("pac_script from inline data", () => {
        const config = toElectronProxyConfig({
            mode: "pac_script",
            pacScript: { data: "function FindProxyForURL(url, host) { return 'DIRECT' }" },
        })
        expect(config?.mode).toBe("pac_script")
        expect(config?.pacScript).toContain("data:application/x-ns-proxy-autoconfig;base64,")
    })

    it("null for incomplete configs", () => {
        expect(toElectronProxyConfig({ mode: "fixed_servers" })).toBeNull()
        expect(toElectronProxyConfig({ mode: "fixed_servers", rules: {} })).toBeNull()
        expect(toElectronProxyConfig({ mode: "pac_script" })).toBeNull()
    })
})

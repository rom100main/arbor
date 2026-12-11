import { describe, expect, it } from "vite-plus/test"

import { authResponseCredentials, decodeAuthResponse } from "../../src/main/extension/web-request"

describe("decodeAuthResponse", () => {
    it("decodes an authCredentials answer", () => {
        expect(
            decodeAuthResponse({
                authCredentials: { username: "user", password: "pass" },
            }),
        ).toEqual({ authCredentials: { username: "user", password: "pass" } })
    })

    it("decodes a cancel answer", () => {
        expect(decodeAuthResponse({ cancel: true })).toEqual({ cancel: true })
    })

    it("rejects what Chrome would not send", () => {
        expect(decodeAuthResponse(null)).toBeNull()
        expect(decodeAuthResponse("nope")).toBeNull()
        expect(decodeAuthResponse({ authCredentials: { username: "u" } })).toBeNull()
        expect(decodeAuthResponse({ authCredentials: { username: 1, password: "p" } })).toBeNull()
    })

    it("ignores fields Chrome ignores", () => {
        expect(
            decodeAuthResponse({
                authCredentials: { username: "u", password: "p", extra: true },
                cancel: false,
                redirectUrl: "https://example.com",
            }),
        ).not.toBeNull()
    })
})

describe("authResponseCredentials", () => {
    it("returns the credentials of an answer", () => {
        expect(
            authResponseCredentials({
                authCredentials: { username: "user", password: "pass" },
            }),
        ).toEqual({ username: "user", password: "pass" })
    })

    it("returns nothing for a cancel, a timeout, or empty credentials", () => {
        expect(authResponseCredentials({ cancel: true })).toBeNull()
        expect(authResponseCredentials(null)).toBeNull()
        expect(
            authResponseCredentials({ authCredentials: { username: "", password: "p" } }),
        ).toBeNull()
        expect(
            authResponseCredentials({ authCredentials: { username: "u", password: "" } }),
        ).toBeNull()
    })
})

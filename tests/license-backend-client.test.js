const assert = require("node:assert/strict");
const test = require("node:test");
const {
    BackendClientError,
    createBackendClient
} = require("../license-backend-client");

test("backend client requires a configured absolute URL", () => {
    assert.throws(
        () => createBackendClient({ baseUrl: "" }),
        error => error instanceof BackendClientError &&
            error.code === "BACKEND_URL_NOT_CONFIGURED"
    );
    assert.throws(
        () => createBackendClient({ baseUrl: "not-a-url" }),
        error => error.code === "BACKEND_URL_INVALID"
    );
    assert.throws(
        () => createBackendClient({ baseUrl: "http://example.com:3200" }),
        error => error.code === "BACKEND_URL_INSECURE"
    );
});

test("backend client classifies unavailable, timeout, invalid JSON and HTTP errors", async () => {
    const unavailable = createBackendClient({
        baseUrl: "https://license.example.test",
        fetchImpl: async () => {
            const error = new TypeError("fetch failed");
            error.cause = Object.assign(new Error("connect ECONNREFUSED"), {
                code: "ECONNREFUSED"
            });
            throw error;
        }
    });
    await assert.rejects(
        unavailable.request("/api/orders"),
        error => error.code === "BACKEND_UNAVAILABLE" &&
            error.causeCode === "ECONNREFUSED"
    );

    const timeout = createBackendClient({
        baseUrl: "https://license.example.test",
        timeoutMs: 1,
        fetchImpl: (_url, options) => new Promise((resolve, reject) => {
            options.signal.addEventListener("abort", () => {
                const error = new Error("aborted");
                error.name = "AbortError";
                reject(error);
            });
        })
    });
    await assert.rejects(
        timeout.request("/api/orders"),
        error => error.code === "BACKEND_TIMEOUT"
    );

    const invalidJson = createBackendClient({
        baseUrl: "https://license.example.test",
        fetchImpl: async () => ({
            ok: true,
            status: 200,
            json: async () => {
                throw new SyntaxError("bad json");
            }
        })
    });
    await assert.rejects(
        invalidJson.request("/api/pricing"),
        error => error.code === "BACKEND_INVALID_RESPONSE"
    );

    const httpError = createBackendClient({
        baseUrl: "https://license.example.test",
        fetchImpl: async () => ({
            ok: false,
            status: 500,
            json: async () => ({ message: "Razorpay order creation failed." })
        })
    });
    await assert.rejects(
        httpError.request("/api/orders"),
        error => error.code === "BACKEND_HTTP_ERROR" &&
            error.status === 500 &&
            error.message.includes("HTTP 500")
    );
});

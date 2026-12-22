class BackendClientError extends Error {
    constructor(message, code, options = {}) {
        super(message);
        this.name = "BackendClientError";
        this.code = code;
        this.status = options.status;
        this.cause = options.cause;
        this.causeCode = options.causeCode;
    }
}

function normalizeBackendUrl(value) {
    if (typeof value !== "string" || !value.trim()) {
        throw new BackendClientError(
            "License backend URL is not configured. Set LICENSE_BACKEND_URL to the deployed HTTPS backend URL.",
            "BACKEND_URL_NOT_CONFIGURED"
        );
    }

    let url;
    try {
        url = new URL(value.trim());
    }
    catch {
        throw new BackendClientError(
            "License backend URL is invalid. Use an absolute HTTP or HTTPS URL.",
            "BACKEND_URL_INVALID"
        );
    }

    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) {
        throw new BackendClientError(
            "License backend URL must be an absolute HTTP or HTTPS URL without credentials.",
            "BACKEND_URL_INVALID"
        );
    }

    const isLocal = url.hostname === "localhost" || url.hostname === "127.0.0.1";
    if (url.protocol !== "https:" && !isLocal) {
        throw new BackendClientError(
            "License backend URL must use HTTPS outside local development.",
            "BACKEND_URL_INSECURE"
        );
    }

    return url.href.replace(/\/+$/, "");
}

function getCauseCode(error) {
    return error && error.cause && error.cause.code
        ? error.cause.code
        : error && error.code;
}

function isCertificateError(code) {
    return [
        "CERT_HAS_EXPIRED",
        "DEPTH_ZERO_SELF_SIGNED_CERT",
        "ERR_TLS_CERT_ALTNAME_INVALID",
        "SELF_SIGNED_CERT_IN_CHAIN",
        "UNABLE_TO_VERIFY_LEAF_SIGNATURE"
    ].includes(code);
}

function createBackendClient({ baseUrl, fetchImpl = global.fetch, timeoutMs = 15000 } = {}) {
    const normalizedBaseUrl = normalizeBackendUrl(baseUrl);

    function buildUrl(path) {
        if (typeof path !== "string" || !path.startsWith("/")) {
            throw new BackendClientError(
                "License backend request path is invalid.",
                "BACKEND_REQUEST_INVALID"
            );
        }
        return `${normalizedBaseUrl}${path}`;
    }

    async function request(path, options = {}) {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), timeoutMs);
        let response;
        const requestUrl = buildUrl(path);
        const method = options.method || "GET";

        try {
            response = await fetchImpl(requestUrl, {
                method,
                headers: options.headers,
                body: options.body,
                signal: controller.signal
            });
        }
        catch (error) {
            const causeCode = getCauseCode(error);
            if (error.name === "AbortError") {
                throw new BackendClientError(
                    "License backend connection timed out.",
                    "BACKEND_TIMEOUT",
                    { cause: error, causeCode }
                );
            }
            if (isCertificateError(causeCode)) {
                throw new BackendClientError(
                    "License backend SSL certificate validation failed.",
                    "BACKEND_SSL_ERROR",
                    { cause: error, causeCode }
                );
            }
            throw new BackendClientError(
                "License backend server is unavailable. Verify the URL and that the server is running.",
                "BACKEND_UNAVAILABLE",
                { cause: error, causeCode }
            );
        }
        finally {
            clearTimeout(timer);
        }

        let json;
        try {
            json = await response.json();
        }
        catch (error) {
            throw new BackendClientError(
                "License backend returned an invalid JSON response.",
                "BACKEND_INVALID_RESPONSE",
                { cause: error, status: response.status }
            );
        }

        if (!response.ok && !options.allowStatuses?.includes(response.status)) {
            const statusMessage = typeof json.message === "string"
                ? json.message
                : "The request was rejected.";
            throw new BackendClientError(
                `License backend returned HTTP ${response.status}: ${statusMessage}`,
                "BACKEND_HTTP_ERROR",
                { status: response.status }
            );
        }

        return { status: response.status, json };
    }

    return {
        request,
        url(path) {
            return buildUrl(path);
        }
    };
}

module.exports = {
    BackendClientError,
    normalizeBackendUrl,
    createBackendClient
};

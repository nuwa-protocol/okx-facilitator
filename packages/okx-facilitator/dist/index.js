import { createHmac } from "node:crypto";
import { toJsonSafe } from "x402/shared";
const DEFAULT_FACILITATOR_URL = "https://web3.okx.com/api/v6/x402";
const JSON_HEADERS = { "Content-Type": "application/json" };
function buildVerifyBody(payload, requirements) {
    return JSON.stringify({
        x402Version: payload.x402Version,
        paymentPayload: toJsonSafe(payload),
        paymentRequirements: toJsonSafe(requirements),
    });
}
function buildListQuery(config = {}) {
    const entries = Object.entries(config).filter(([, value]) => value !== undefined);
    if (entries.length === 0)
        return "";
    const params = new URLSearchParams(entries.map(([key, value]) => [key, String(value)]));
    const query = params.toString();
    return query ? `?${query}` : "";
}
export function normalizeFacilitatorUrl(facilitator) {
    if (!facilitator)
        return undefined;
    return {
        ...facilitator,
        url: facilitator.url.replace(/\/$/, ""),
    };
}
function formatToOkxTimestamp(timestamp) {
    if (!timestamp)
        timestamp = new Date();
    if (typeof timestamp === "string")
        return timestamp;
    const iso = timestamp.toISOString();
    return `${iso.slice(0, -5)}Z`;
}
function ensureLeadingSlash(path) {
    return path.startsWith("/") ? path : `/${path}`;
}
function serializeGetParams(params) {
    if (!params)
        return "";
    if (typeof params === "string") {
        if (!params.trim())
            return "";
        return params.startsWith("?") ? params : `?${params}`;
    }
    if (params instanceof URLSearchParams) {
        const asString = params.toString();
        return asString ? `?${asString}` : "";
    }
    const search = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) {
        if (value === undefined || value === null)
            continue;
        if (Array.isArray(value)) {
            for (const item of value) {
                search.append(key, String(item));
            }
            continue;
        }
        search.append(key, String(value));
    }
    const serialized = search.toString();
    return serialized ? `?${serialized}` : "";
}
function serializePostParams(params) {
    if (!params)
        return "";
    if (typeof params === "string")
        return params;
    if (params instanceof URLSearchParams)
        return params.toString();
    return JSON.stringify(params);
}
function buildOkxPayloadFragment(method, params) {
    if (method === "GET")
        return serializeGetParams(params);
    if (method === "POST")
        return serializePostParams(params);
    if (typeof params === "string")
        return params;
    return params ? JSON.stringify(params) : "";
}
export function prehashOkxRequest(timestamp, method, requestPath, payloadFragment) {
    return `${timestamp}${method}${requestPath}${payloadFragment}`;
}
export function signOkxPayload(payload, secretKey) {
    return createHmac("sha256", secretKey).update(payload).digest("base64");
}
export function createOkxAuthHeaders(credentials, options) {
    const method = options.method.toUpperCase();
    const requestPath = ensureLeadingSlash(options.requestPath);
    const timestamp = formatToOkxTimestamp(options.timestamp);
    const payloadFragment = buildOkxPayloadFragment(method, options.params);
    const payload = prehashOkxRequest(timestamp, method, requestPath, payloadFragment);
    const signature = signOkxPayload(payload, credentials.secretKey);
    return {
        headers: {
            "OK-ACCESS-KEY": credentials.apiKey,
            "OK-ACCESS-SIGN": signature,
            "OK-ACCESS-TIMESTAMP": timestamp,
            "OK-ACCESS-PASSPHRASE": credentials.passphrase,
        },
        signature,
        timestamp,
        payloadFragment,
    };
}
export function useOkxFacilitator(options) {
    const { credentials } = options;
    if (!credentials.apiKey ||
        !credentials.secretKey ||
        !credentials.passphrase) {
        throw new Error("OKX credentials must include apiKey, secretKey, passphrase");
    }
    const normalizedFacilitatorUrl = normalizeFacilitatorUrl({
        url: options.baseUrl ?? DEFAULT_FACILITATOR_URL,
    })?.url ?? DEFAULT_FACILITATOR_URL;
    const baseUrl = new URL(normalizedFacilitatorUrl);
    const baseOrigin = `${baseUrl.protocol}//${baseUrl.host}`;
    const basePath = baseUrl.pathname.replace(/\/$/, "");
    function resolveEndpoint(endpoint, query = "") {
        const requestPath = `${basePath}${endpoint}`;
        const fullPath = `${requestPath}${query}`;
        return {
            requestPath,
            url: `${baseOrigin}${fullPath}`,
        };
    }
    async function verify(payload, requirements) {
        const { requestPath, url } = resolveEndpoint("/verify");
        const body = buildVerifyBody(payload, requirements);
        const signed = createOkxAuthHeaders(credentials, {
            method: "POST",
            requestPath,
            params: body,
        });
        const res = await fetch(url, {
            method: "POST",
            headers: { ...JSON_HEADERS, ...signed.headers },
            body,
        });
        if (res.status !== 200) {
            throw new Error(`Failed to verify payment: ${res.statusText}`);
        }
        return (await res.json());
    }
    async function settle(payload, requirements) {
        const { requestPath, url } = resolveEndpoint("/settle");
        const body = buildVerifyBody(payload, requirements);
        const signed = createOkxAuthHeaders(credentials, {
            method: "POST",
            requestPath,
            params: body,
        });
        const res = await fetch(url, {
            method: "POST",
            headers: { ...JSON_HEADERS, ...signed.headers },
            body,
        });
        if (res.status !== 200) {
            const text = res.statusText;
            throw new Error(`Failed to settle payment: ${res.status} ${text}`);
        }
        return (await res.json());
    }
    async function supported() {
        const { requestPath, url } = resolveEndpoint("/supported");
        const signed = createOkxAuthHeaders(credentials, {
            method: "GET",
            requestPath,
        });
        const res = await fetch(url, {
            method: "GET",
            headers: { ...JSON_HEADERS, ...signed.headers },
        });
        if (res.status !== 200) {
            throw new Error(`Failed to get supported payment kinds: ${res.statusText}`);
        }
        return (await res.json());
    }
    async function list(config = {}) {
        const endpoint = "/discovery/resources";
        const query = buildListQuery(config);
        const { requestPath, url } = resolveEndpoint(endpoint, query);
        const signed = createOkxAuthHeaders(credentials, {
            method: "GET",
            requestPath,
            params: query || undefined,
        });
        const res = await fetch(url, {
            method: "GET",
            headers: { ...JSON_HEADERS, ...signed.headers },
        });
        if (res.status !== 200) {
            const text = res.statusText;
            throw new Error(`Failed to list discovery: ${res.status} ${text}`);
        }
        return (await res.json());
    }
    return { verify, settle, supported, list, url: normalizedFacilitatorUrl };
}
export const useOKXFacilitator = useOkxFacilitator;
export { getOkxPaywallHtml } from "./paywall.js";
//# sourceMappingURL=index.js.map
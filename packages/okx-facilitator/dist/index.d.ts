import type { ListDiscoveryResourcesRequest, ListDiscoveryResourcesResponse, PaymentPayload, PaymentRequirements, SettleResponse, SupportedPaymentKindsResponse, VerifyResponse } from "x402/types";
export interface OkxApiCredentials {
    apiKey: string;
    secretKey: string;
    passphrase: string;
}
type OkxSerializableParams = Record<string, unknown> | URLSearchParams | string | undefined;
export interface OkxAuthHeaderOptions {
    method: string;
    requestPath: string;
    params?: OkxSerializableParams;
    timestamp?: Date | string;
}
export interface OkxAuthHeaderResult {
    headers: Record<string, string>;
    signature: string;
    timestamp: string;
    payloadFragment: string;
}
export interface UseOkxFacilitatorOptions {
    credentials: OkxApiCredentials;
    baseUrl?: string;
}
export interface OkxFacilitatorClient {
    verify(payload: PaymentPayload, requirements: PaymentRequirements): Promise<VerifyResponse>;
    settle(payload: PaymentPayload, requirements: PaymentRequirements): Promise<SettleResponse>;
    supported(): Promise<SupportedPaymentKindsResponse>;
    list(config?: ListDiscoveryResourcesRequest): Promise<ListDiscoveryResourcesResponse>;
    url: string;
}
export declare function normalizeFacilitatorUrl<T extends {
    url: string;
}>(facilitator: T | undefined): T | undefined;
export declare function prehashOkxRequest(timestamp: string, method: string, requestPath: string, payloadFragment: string): string;
export declare function signOkxPayload(payload: string, secretKey: string): string;
export declare function createOkxAuthHeaders(credentials: OkxApiCredentials, options: OkxAuthHeaderOptions): OkxAuthHeaderResult;
export declare function useOkxFacilitator(options: UseOkxFacilitatorOptions): OkxFacilitatorClient;
export declare const useOKXFacilitator: typeof useOkxFacilitator;
export { getOkxPaywallHtml } from "./paywall.js";
export type { GetOkxPaywallHtmlOptions } from "./paywall.js";
//# sourceMappingURL=index.d.ts.map
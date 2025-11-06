import type { PaymentRequirements } from "x402/types";
type OkxNetwork = "x-layer" | "x-layer-testnet";
export interface GetOkxPaywallHtmlOptions {
    amount: number;
    currentUrl: string;
    paymentRequirements: PaymentRequirements[];
    network: OkxNetwork;
    assetAddress: `0x${string}`;
    assetName: string;
    cdpClientKey?: string;
    appName?: string;
    appLogo?: string;
    sessionTokenEndpoint?: string;
}
export declare function getOkxPaywallHtml(options: GetOkxPaywallHtmlOptions): string;
export {};
//# sourceMappingURL=paywall.d.ts.map
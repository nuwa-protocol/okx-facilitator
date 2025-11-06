## okx-facilitator-hono

Minimal Hono server that gates an endpoint with x402 payments using the OKX facilitator.

### Setup

1. Copy `.env.example` to `.env` and fill in your OKX API credentials.
   - `OKX_ACCESS_KEY`, `OKX_SECRET_KEY`, `OKX_PASSPHRASE` must be provided.
   - `X402_PAY_TO` defaults to `0x0000000000000000000000000000000000000000`; override it to receive payments.
   - `X402_ASSET_ADDRESS` defaults to `0xcb8bf24c6ce16ad21d707c9505421a17f2bec79d`; set a different token if needed.
   - `X402_NETWORK` defaults to `x-layer-testnet`. Only `x-layer-testnet` and `x-layer` are supported.
   - `X402_PRICE_USD` defaults to `0.1` (10¢) if unset.
   - `OKX_FACILITATOR_URL` can be omitted to use the default OKX endpoint.
   - `X402_ASSET_DECIMALS` defaults to `6`, and `X402_ASSET_NAME` defaults to `USD Coin`; override them when the settlement token differs.
   - Browser paywall responses use `getOkxPaywallHtml` from `okx-facilitator`, so the rendered checkout knows the correct X Layer token metadata.
2. Install dependencies:
   ```bash
   pnpm install
   ```
3. Start the server:
   ```bash
   pnpm dev
   ```

The application serves `GET /protected-route` on `http://localhost:3000` by default.  
Requests must include a valid `X-PAYMENT` header that satisfies the configured price and network.  
On successful settlement the response will include an `X-PAYMENT-RESPONSE` header with facilitator details.

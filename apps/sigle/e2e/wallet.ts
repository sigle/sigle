import type { BrowserContext } from "@playwright/test";
import type { ClarityValue, TupleCV } from "@stacks/transactions";
import { hashMessage } from "@stacks/encryption";
import {
  Cl,
  ClarityType,
  compressPublicKey,
  getAddressFromPrivateKey,
  privateKeyToPublic,
  signMessageHashRsv,
  signStructuredData,
} from "@stacks/transactions";
import { createHash } from "node:crypto";

export interface TestWallet {
  readonly address: string;
  readonly privateKey: string;
  readonly publicKey: string;
}

/** Name the wallet is listed under in the wallet selection of Stacks Connect. */
export const TEST_WALLET_NAME = "E2E Wallet";

/**
 * ID of the wallet in Stacks Connect: the property of `window` it calls, see
 * `registerWalletProvider`.
 */
export const TEST_WALLET_ID = "SigleE2EWallet";

/** The address as the app shows it, see `formatReadableAddress`. */
export const shortAddress = (address: string): string =>
  `${address.slice(0, 6)}...${address.slice(-4)}`;

/**
 * A testnet wallet whose private key is the hash of `seed`: a seed always
 * gives the same wallet, and no test wallet holds anything.
 */
export const createTestWallet = (seed: string): TestWallet => {
  // The trailing `01` marks the key as compressed, as wallets use them.
  const privateKey = `${createHash("sha256")
    .update(`sigle-e2e-wallet:${seed}`)
    .digest("hex")}01`;

  return {
    address: getAddressFromPrivateKey(privateKey, "testnet"),
    privateKey,
    publicKey: compressPublicKey(privateKeyToPublic(privateKey)),
  };
};

/**
 * Signs a message the way a Stacks wallet answers `stx_signMessage`: the RSV
 * signature of the prefixed message hash.
 */
export const signMessage = (wallet: TestWallet, message: string): string =>
  signMessageHashRsv({
    messageHash: Buffer.from(hashMessage(message)).toString("hex"),
    privateKey: wallet.privateKey,
  });

/**
 * Signs SIP-018 structured data the way a Stacks wallet answers
 * `stx_signStructuredMessage`.
 */
export const signStructuredMessage = (
  wallet: TestWallet,
  payload: { readonly domain: TupleCV; readonly message: ClarityValue },
): string =>
  signStructuredData({
    domain: payload.domain,
    message: payload.message,
    privateKey: wallet.privateKey,
  });

/** Methods of the wallet API the test wallet answers. */
export type WalletMethod =
  | "getAddresses"
  | "stx_signMessage"
  | "stx_signStructuredMessage";

/**
 * JSON-RPC error code of a request the user rejected in their wallet, see
 * `JsonRpcErrorCode.UserRejection` of Stacks Connect.
 */
const USER_REJECTION = -32_000;

interface WalletRequestParams {
  readonly domain?: string;
  readonly message?: string;
}

/** The answer of the wallet to a request, without its JSON-RPC envelope. */
type WalletAnswer =
  | {
      readonly result:
        | {
            readonly addresses: ReadonlyArray<{
              readonly address: string;
              readonly publicKey: string;
              readonly symbol: string;
            }>;
          }
        | { readonly publicKey: string; readonly signature: string };
    }
  | { readonly error: { readonly code: number; readonly message: string } };

declare global {
  interface Window {
    SigleE2EWallet?: {
      request: (
        method: string,
        params?: WalletRequestParams,
      ) => Promise<WalletAnswer & { id: string; jsonrpc: "2.0" }>;
    };
    /** Answers a request in the test process, see `installWallet`. */
    sigleE2EWalletAnswer: (
      method: string,
      params?: WalletRequestParams,
    ) => Promise<WalletAnswer>;
    wbip_providers?: Array<{ id: string; name: string; icon: string }>;
  }
}

/**
 * Runs in the page before its own scripts. Registers a wallet the way a
 * browser extension does (WBIP-004): Stacks Connect lists the providers of
 * `window.wbip_providers` and calls the one the user picks.
 *
 * Serialized by Playwright, so it can only use its argument.
 */
const registerWalletProvider = (name: string) => {
  window.SigleE2EWallet = {
    request: async (method, params) => ({
      id: crypto.randomUUID(),
      jsonrpc: "2.0",
      ...(await window.sigleE2EWalletAnswer(method, params)),
    }),
  };

  window.wbip_providers = [
    {
      // `TEST_WALLET_ID`, which this function cannot read.
      id: "SigleE2EWallet",
      name,
      icon: "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg'/%3E",
    },
  ];
};

export interface InstalledWallet extends TestWallet {
  /**
   * Makes the wallet reject its next `method` request, as a user who cancels
   * it in their wallet. Resolves once the wallet rejected it.
   */
  readonly rejectNext: (method: WalletMethod) => Promise<void>;
}

/**
 * Makes `wallet` the wallet installed in every page of the context. The app
 * talks to it through Stacks Connect like to any wallet, and it approves every
 * request but the ones `rejectNext` names. The private key stays in the test
 * process, which answers for the page.
 */
export const installWallet = async (
  context: BrowserContext,
  wallet: TestWallet,
): Promise<InstalledWallet> => {
  const rejections = new Map<string, () => void>();

  const answer = (
    method: string,
    params?: WalletRequestParams,
  ): WalletAnswer => {
    const onRejected = rejections.get(method);

    if (onRejected) {
      rejections.delete(method);
      onRejected();

      return {
        error: { code: USER_REJECTION, message: "User rejected the request" },
      };
    }

    if (method === "getAddresses") {
      return {
        result: {
          addresses: [
            {
              symbol: "STX",
              address: wallet.address,
              publicKey: wallet.publicKey,
            },
          ],
        },
      };
    }

    if (method === "stx_signMessage" && params?.message !== undefined) {
      return {
        result: {
          signature: signMessage(wallet, params.message),
          publicKey: wallet.publicKey,
        },
      };
    }

    if (
      method === "stx_signStructuredMessage" &&
      params?.domain !== undefined &&
      params?.message !== undefined
    ) {
      const domain = Cl.deserialize(params.domain);
      const message = Cl.deserialize(params.message);

      if (domain.type !== ClarityType.Tuple) {
        throw new Error("Expected a Clarity tuple for SIP-018 domain");
      }

      return {
        result: {
          signature: signStructuredMessage(wallet, { domain, message }),
          publicKey: wallet.publicKey,
        },
      };
    }

    throw new Error(`The e2e wallet does not support ${method}`);
  };

  await context.exposeFunction("sigleE2EWalletAnswer", answer);
  await context.addInitScript(registerWalletProvider, TEST_WALLET_NAME);

  return {
    ...wallet,
    rejectNext: (method) =>
      new Promise((resolve) => {
        rejections.set(method, resolve);
      }),
  };
};

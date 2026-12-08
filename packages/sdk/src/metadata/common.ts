import { validateStacksAddress } from "@stacks/transactions";
import * as z from "zod";
import { POST_METADATA_LIMITS } from "./limits.js";

// A Stacks address: `S`, a version (`P`/`M` mainnet, `T`/`N` testnet) and the
// c32check encoding of the 20-byte hash160 and its 4-byte checksum. The 24
// bytes take at most 39 characters; each leading zero byte is one `0` and
// leading zero digits are dropped, so a hash160 starting with 0x01 takes 37
// and an all-zero payload 24. The checksum is checked too.
export const StacksAddressSchema = z
  .string()
  .regex(/^S[PMTN][0-9A-HJKMNP-TV-Z]{24,39}$/, {
    message: "Expected a Stacks address",
  })
  .refine(validateStacksAddress, { message: "Expected a Stacks address" });

// A recoverable secp256k1 signature, as Stacks wallets return it: 65 bytes in
// hex, the recovery id first.
export const SignatureSchema = z
  .string()
  .regex(/^[0-9a-fA-F]{130}$/, {
    message: "Expected a signature of 130 hexadecimal characters (RSV)",
  })
  .meta({
    description:
      'Stacks SIP-018 structured data signature (130 hexadecimal characters, RSV) over `{ action: "publish-post", id, title, hash }` with domain `{ name: "Sigle", version: "1", "chain-id" }`, where `hash` is the SHA-256 digest of the RFC 8785 (JCS) canonical JSON metadata payload without `signature`.',
  });

// BCP 47 language tags: a language, an optional script, an optional region and
// variants, such as `en`, `pt-BR`, `zh-Hant-TW` or `de-CH-1996`.
export const LocaleSchema = z
  .string()
  .max(POST_METADATA_LIMITS.locale)
  .regex(
    /^[a-zA-Z]{2,3}(?:-[a-zA-Z]{4})?(?:-(?:[a-zA-Z]{2}|[0-9]{3}))?(?:-(?:[a-zA-Z0-9]{5,8}|[0-9][a-zA-Z0-9]{3}))*$/,
    { message: "Expected a BCP 47 language tag, such as en or pt-BR" },
  )
  .meta({
    description: "BCP 47 language tag, such as `en` or `pt-BR`.",
  });

export const TagSchema = z
  .string()
  .min(1)
  .max(POST_METADATA_LIMITS.tag)
  .regex(/\S/, { message: "Expected a tag that is not only whitespace" })
  .meta({
    description: "Topic tag.",
  });

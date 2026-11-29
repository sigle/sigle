import { validateStacksAddress } from "@stacks/transactions";
import * as z from "zod";
import { POST_METADATA_LIMITS } from "./limits.js";

// A Stacks address: `S`, a version (`P`/`M` mainnet, `T`/`N` testnet) and a
// c32check-encoded hash, whose checksum is also checked.
export const StacksAddressSchema = z
  .string()
  .regex(/^S[PMTN][0-9A-HJKMNP-TV-Z]{38,39}$/, {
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
      "Stacks wallet signature over the canonical JSON metadata payload, 130 hexadecimal characters (RSV).",
  });

// BCP 47 language tags: a language, an optional script, an optional region and
// variants, such as `en`, `pt-BR`, `zh-Hant-TW` or `de-CH-1996`.
export const LocaleSchema = z
  .string()
  .max(35)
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

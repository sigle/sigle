import type { VerificationResult } from "@otskit/client";
import { describe, expect, it } from "@effect/vitest";
import {
  DetachedTimestampFile,
  StampError,
  UpgradeError,
  ValidationError,
} from "@otskit/client";
import { Effect } from "effect";
import { readFileSync } from "node:fs";
import {
  makeOpenTimestampsService,
  OtsInvalidProofError,
  OtsNotAnchoredError,
  OtsStampError,
  OtsUpgradeError,
} from "@/services/opentimestamps";

interface FakeClient {
  readonly stamp: (hash: Buffer | string) => Promise<Buffer>;
  readonly upgrade: (proof: Buffer) => Promise<Buffer>;
  readonly verify: (
    proof: Buffer,
    originalDataHash?: Buffer | string,
  ) => Promise<VerificationResult>;
}

// A proof upgraded by the four default calendars, archived on Arweave as
// fylc4YWPWJft7OD1MwkjIq_PhSOXqvENtnvLU-bIDaw. Two calendars reached Bitcoin
// in block 977669, the others in blocks 977673 and 977703.
const UPGRADED_PROOF = readFileSync(
  new URL("fixtures/opentimestamps-upgraded.ots", import.meta.url),
);

// Raw header of Bitcoin block 977669.
const BLOCK_977669_HEADER = Buffer.from(
  "00e0002078ed79d848817eb7e256c37f213ec206adaeea4b4c760000000000000000000032691cf3f3b179fea5913226dbfcbc38862a2a8cfdbdfa73bf8891d209650b23fd0c086b731602178c5de79f",
  "hex",
);

const makeFakeClient = (overrides: Partial<FakeClient>): FakeClient => ({
  stamp: async () => Buffer.from("pending"),
  upgrade: async () => Buffer.from("upgraded"),
  verify: async () => ({
    status: "pending",
    reason: "not confirmed yet",
  }),
  ...overrides,
});

describe("opentimestamps service", () => {
  it.effect("stamps a hash and returns the pending proof", () =>
    Effect.gen(function* () {
      const hashes: Array<Buffer | string> = [];
      const pendingProof = Buffer.from("pending-proof");

      const service = makeOpenTimestampsService(
        makeFakeClient({
          stamp: async (hash) => {
            hashes.push(hash);

            return pendingProof;
          },
        }),
      );

      const proof = yield* service.stamp("a".repeat(64));

      expect({ hashes, proof }).toStrictEqual({
        hashes: ["a".repeat(64)],
        proof: pendingProof,
      });
    }),
  );

  it.effect("wraps StampError in OtsStampError", () =>
    Effect.gen(function* () {
      const service = makeOpenTimestampsService(
        makeFakeClient({
          stamp: async () => {
            throw new StampError(
              "Insufficient successful submissions (0/2 required)",
              [],
              [],
            );
          },
        }),
      );

      const error = yield* service.stamp("a".repeat(64)).pipe(Effect.flip);

      expect(error).toBeInstanceOf(OtsStampError);
      expect(error._tag).toBe("OtsStampError");
      expect(error.message).toBe(
        "Insufficient successful submissions (0/2 required)",
      );
    }),
  );

  it.effect(
    "prunes the upgraded proof to its earliest Bitcoin attestation",
    () =>
      Effect.gen(function* () {
        const service = makeOpenTimestampsService(
          makeFakeClient({ upgrade: async () => UPGRADED_PROOF }),
        );

        const proof = yield* service.upgrade(Buffer.from("pending"));

        const original = DetachedTimestampFile.deserialize(UPGRADED_PROOF);
        const pruned = DetachedTimestampFile.deserialize(proof);
        const blockTime = yield* Effect.promise(() =>
          pruned.timestamp.verifyBitcoin({
            getBlockHeader: async (height) => {
              expect(height).toBe(977_669);

              return BLOCK_977669_HEADER;
            },
          }),
        );

        expect({
          bytes: proof.length,
          fileDigest: Buffer.from(pruned.fileDigest()).toString("hex"),
          attestations: pruned.timestamp
            .getAttestations()
            .map((attestation) =>
              attestation.kind === "bitcoin"
                ? `bitcoin:${attestation.height}`
                : attestation.kind,
            ),
          blockTime,
        }).toStrictEqual({
          bytes: 1236,
          fileDigest: Buffer.from(original.fileDigest()).toString("hex"),
          attestations: ["bitcoin:977669"],
          blockTime: BLOCK_977669_HEADER.readUInt32LE(68),
        });
      }),
  );

  it.effect("maps UpgradeError to OtsNotAnchoredError", () =>
    Effect.gen(function* () {
      const service = makeOpenTimestampsService(
        makeFakeClient({
          upgrade: async () => {
            throw new UpgradeError("No calendar has confirmed the timestamp");
          },
        }),
      );

      const error = yield* service
        .upgrade(Buffer.from("pending"))
        .pipe(Effect.flip);

      expect(error).toBeInstanceOf(OtsNotAnchoredError);
      expect(error._tag).toBe("OtsNotAnchoredError");
    }),
  );

  it.effect("maps ValidationError to OtsInvalidProofError", () =>
    Effect.gen(function* () {
      const service = makeOpenTimestampsService(
        makeFakeClient({
          upgrade: async () => {
            throw new ValidationError("Invalid .ots proof format");
          },
        }),
      );

      const error = yield* service
        .upgrade(Buffer.from("pending"))
        .pipe(Effect.flip);

      expect(error).toBeInstanceOf(OtsInvalidProofError);
      expect(error._tag).toBe("OtsInvalidProofError");
      expect(error.message).toBe(
        "Stored OpenTimestamps pending proof is invalid: Invalid .ots proof format",
      );
    }),
  );

  it.effect("maps unexpected upgrade failures to OtsUpgradeError", () =>
    Effect.gen(function* () {
      const service = makeOpenTimestampsService(
        makeFakeClient({
          upgrade: async () => {
            throw new Error("socket hang up");
          },
        }),
      );

      const error = yield* service
        .upgrade(Buffer.from("pending"))
        .pipe(Effect.flip);

      expect(error).toBeInstanceOf(OtsUpgradeError);
      expect(error._tag).toBe("OtsUpgradeError");
      expect(error.message).toBe("socket hang up");
    }),
  );

  it.effect("returns the verification result", () =>
    Effect.gen(function* () {
      const verification: VerificationResult = {
        status: "verified",
        blockHeight: 812_345,
        blockTime: 1_700_000_000,
      };

      const service = makeOpenTimestampsService(
        makeFakeClient({ verify: async () => verification }),
      );

      const result = yield* service.verify(
        Buffer.from("proof"),
        "a".repeat(64),
      );

      expect(result).toStrictEqual(verification);
    }),
  );

  it.effect("returns a network_error status when verification throws", () =>
    Effect.gen(function* () {
      const service = makeOpenTimestampsService(
        makeFakeClient({
          verify: async () => {
            throw new Error("esplora unreachable");
          },
        }),
      );

      const result = yield* service.verify(
        Buffer.from("proof"),
        "a".repeat(64),
      );

      expect(result).toStrictEqual({
        status: "network_error",
        reason: "esplora unreachable",
      });
    }),
  );
});

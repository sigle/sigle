import type { VerificationResult } from "@otskit/client";
import { describe, expect, it } from "@effect/vitest";
import {
  DetachedTimestampFile,
  StampError,
  Timestamp,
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

// A real proof upgraded by the four default calendars. Two calendars reached
// Bitcoin in block 977669, the others in blocks 977673 and 977703.
const UPGRADED_PROOF = readFileSync(
  new URL("fixtures/opentimestamps-upgraded.ots", import.meta.url),
);

// Raw header of Bitcoin block 977669.
const BLOCK_977669_HEADER = Buffer.from(
  "00e0002078ed79d848817eb7e256c37f213ec206adaeea4b4c760000000000000000000032691cf3f3b179fea5913226dbfcbc38862a2a8cfdbdfa73bf8891d209650b23fd0c086b731602178c5de79f",
  "hex",
);

const CONTENT_HASH = Buffer.from(
  DetachedTimestampFile.deserialize(UPGRADED_PROOF).fileDigest(),
).toString("hex");

/** A proof's attestations, as `bitcoin:<height>` or their kind. */
const attestationsOf = (proof: Uint8Array): Array<string> =>
  DetachedTimestampFile.deserialize(proof)
    .timestamp.getAttestations()
    .map((attestation) =>
      attestation.kind === "bitcoin"
        ? `bitcoin:${attestation.height}`
        : attestation.kind,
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

  it.effect(
    "verifies the earliest Bitcoin attestation and keeps only its path",
    () =>
      Effect.gen(function* () {
        const checked: Array<Array<string>> = [];
        const service = makeOpenTimestampsService(
          makeFakeClient({
            verify: async (proof, hash) => {
              checked.push(attestationsOf(proof));
              const file = DetachedTimestampFile.deserialize(proof);
              expect(Buffer.from(file.fileDigest()).toString("hex")).toBe(hash);
              const blockTime = await file.timestamp.verifyBitcoin({
                getBlockHeader: async (height) => {
                  expect(height).toBe(977_669);

                  return BLOCK_977669_HEADER;
                },
              });

              return { status: "verified", blockHeight: 977_669, blockTime };
            },
          }),
        );

        const result = yield* service.verify(UPGRADED_PROOF, CONTENT_HASH);

        expect({
          checked,
          status: result.status,
          blockTime: result.status === "verified" ? result.blockTime : null,
          bytes: result.status === "verified" ? result.proof.length : null,
          attestations:
            result.status === "verified" ? attestationsOf(result.proof) : null,
        }).toStrictEqual({
          checked: [["bitcoin:977669"]],
          status: "verified",
          blockTime: BLOCK_977669_HEADER.readUInt32LE(68),
          bytes: 1236,
          attestations: ["bitcoin:977669"],
        });
      }),
  );

  it.effect("reports invalid only when every Bitcoin path was checked", () =>
    Effect.gen(function* () {
      // A faulty calendar's proof: 12 Bitcoin attestations, 2 more than
      // verify checks.
      const original = DetachedTimestampFile.deserialize(UPGRADED_PROOF);
      const bitcoin = original.timestamp
        .getAttestations()
        .find((attestation) => attestation.kind === "bitcoin");

      if (bitcoin?.kind !== "bitcoin") {
        throw new Error("The fixture has no Bitcoin attestation");
      }

      const root = new Timestamp(original.fileDigest());

      for (let height = 900_011; height >= 900_000; height--) {
        root.addAttestation({ ...bitcoin, height });
      }

      const manyPaths = Buffer.from(
        new DetachedTimestampFile(original.fileHashOp, root).serializeToBytes(),
      );

      const checked: Array<Array<string>> = [];
      const service = makeOpenTimestampsService(
        makeFakeClient({
          verify: async (proof) => {
            checked.push(attestationsOf(proof));

            return { status: "invalid", reason: "Merkle root mismatch" };
          },
        }),
      );

      const allChecked = yield* service.verify(UPGRADED_PROOF, CONTENT_HASH);
      const checkedOfAll = checked.splice(0);
      const someUnchecked = yield* service.verify(manyPaths, CONTENT_HASH);

      expect({
        allChecked,
        checkedOfAll,
        someUnchecked,
        checkedOfSome: checked,
      }).toStrictEqual({
        allChecked: { status: "invalid", reason: "Merkle root mismatch" },
        checkedOfAll: [
          ["bitcoin:977669"],
          ["bitcoin:977669"],
          ["bitcoin:977673"],
          ["bitcoin:977703"],
        ],
        someUnchecked: {
          status: "pending",
          reason:
            "None of the 10 earliest Bitcoin attestations verify, 2 more were not checked",
        },
        checkedOfSome: Array.from({ length: 10 }, (_, index) => [
          `bitcoin:${900_000 + index}`,
        ]),
      });
    }),
  );

  it.effect("skips a Bitcoin attestation that does not verify", () =>
    Effect.gen(function* () {
      const checked: Array<Array<string>> = [];
      const service = makeOpenTimestampsService(
        makeFakeClient({
          verify: async (proof) => {
            const attestations = attestationsOf(proof);
            checked.push(attestations);

            return attestations[0] === "bitcoin:977669"
              ? { status: "invalid", reason: "Merkle root mismatch" }
              : { status: "verified", blockHeight: 977_673, blockTime: 1 };
          },
        }),
      );

      const result = yield* service.verify(UPGRADED_PROOF, CONTENT_HASH);

      expect({
        checked,
        status: result.status,
        attestations:
          result.status === "verified" ? attestationsOf(result.proof) : null,
      }).toStrictEqual({
        checked: [["bitcoin:977669"], ["bitcoin:977669"], ["bitcoin:977673"]],
        status: "verified",
        attestations: ["bitcoin:977673"],
      });
    }),
  );

  it.effect("stops at a network error instead of keeping a later block", () =>
    Effect.gen(function* () {
      const checked: Array<Array<string>> = [];
      const service = makeOpenTimestampsService(
        makeFakeClient({
          verify: async (proof) => {
            checked.push(attestationsOf(proof));

            return { status: "network_error", reason: "esplora timed out" };
          },
        }),
      );

      const result = yield* service.verify(UPGRADED_PROOF, CONTENT_HASH);

      expect({ checked, result }).toStrictEqual({
        checked: [["bitcoin:977669"]],
        result: { status: "network_error", reason: "esplora timed out" },
      });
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

      const result = yield* service.verify(UPGRADED_PROOF, CONTENT_HASH);

      expect(result).toStrictEqual({
        status: "network_error",
        reason: "esplora unreachable",
      });
    }),
  );
});

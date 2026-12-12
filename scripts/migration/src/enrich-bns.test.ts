import { describe, expect, it } from "@effect/vitest";
import { Cl, cvToHex } from "@stacks/transactions";
import { Effect, Layer, Schedule } from "effect";
import { HttpClient, HttpClientResponse } from "effect/http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { loadBnsCache } from "./archive-sources";
import { enrichAddresses, lookupAddressNames } from "./enrich-bns";

const ADDR_A = "SP3BHB4TVD918RX3MDHNZWSWKVXEV92CE10VQ97PQ";
const ADDR_B = "SP1TVQ5GZS2X2SVHYK4B2YJMQ1186JZA1GM43K1RB";

const instantRetry = Schedule.recurs(2);

describe("enrich-bns", () => {
  it.effect(
    "merges and deduplicates BNS v1 contract and BNS v2 API names",
    () =>
      Effect.gen(function* () {
        const bnsV1Result = Cl.ok(
          Cl.tuple({
            name: Cl.bufferFromUtf8("alice"),
            namespace: Cl.bufferFromUtf8("id.stx"),
          }),
        );

        const clientLayer = Layer.succeed(
          HttpClient.HttpClient,
          HttpClient.make((request, url) =>
            Effect.sync(() => {
              if (url.hostname === "hiro.test") {
                return HttpClientResponse.fromWeb(
                  request,
                  Response.json({ okay: true, result: cvToHex(bnsV1Result) }),
                );
              }

              return HttpClientResponse.fromWeb(
                request,
                Response.json({
                  names: [
                    { full_name: "Alice.btc" },
                    { full_name: "alice.id.stx" },
                  ],
                }),
              );
            }),
          ),
        );

        const names = yield* lookupAddressNames(ADDR_A, {
          hiroApiUrl: "https://hiro.test",
          bnsV2ApiUrl: "https://bnsv2.test",
          retrySchedule: instantRetry,
        }).pipe(Effect.provide(clientLayer));

        expect(names).toEqual(["alice.btc", "alice.id.stx"]);
      }),
  );

  it.effect("retries 429 and 5xx responses before succeeding", () =>
    Effect.gen(function* () {
      let v1Attempts = 0;
      let v2Attempts = 0;

      const bnsV1Result = Cl.ok(
        Cl.tuple({
          name: Cl.bufferFromUtf8("bob"),
          namespace: Cl.bufferFromUtf8("btc"),
        }),
      );

      const clientLayer = Layer.succeed(
        HttpClient.HttpClient,
        HttpClient.make((request, url) =>
          Effect.sync(() => {
            if (url.hostname === "hiro.test") {
              v1Attempts++;

              if (v1Attempts === 1) {
                return HttpClientResponse.fromWeb(
                  request,
                  new Response("rate limited", { status: 429 }),
                );
              }

              return HttpClientResponse.fromWeb(
                request,
                Response.json({ okay: true, result: cvToHex(bnsV1Result) }),
              );
            }

            v2Attempts++;

            if (v2Attempts === 1) {
              return HttpClientResponse.fromWeb(
                request,
                new Response("upstream error", { status: 503 }),
              );
            }

            return HttpClientResponse.fromWeb(
              request,
              Response.json({ names: [{ full_name: "bob.btc" }] }),
            );
          }),
        ),
      );

      const names = yield* lookupAddressNames(ADDR_A, {
        hiroApiUrl: "https://hiro.test",
        bnsV2ApiUrl: "https://bnsv2.test",
        retrySchedule: instantRetry,
      }).pipe(Effect.provide(clientLayer));

      expect(v1Attempts).toBe(2);
      expect(v2Attempts).toBe(2);
      expect(names).toEqual(["bob.btc"]);
    }),
  );

  it.effect(
    "resumes from an existing JSONL cache and skips cached addresses",
    () =>
      Effect.gen(function* () {
        const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "sigle-bns-"));
        const outPath = path.join(tmpDir, "bns-cache.jsonl");

        try {
          fs.writeFileSync(
            outPath,
            `${JSON.stringify({ address: ADDR_A, names: ["cached.btc"] })}\n`,
          );

          const requestedUrls: Array<string> = [];
          const clientLayer = Layer.succeed(
            HttpClient.HttpClient,
            HttpClient.make((request, url) =>
              Effect.sync(() => {
                requestedUrls.push(url.toString());

                if (url.hostname === "hiro.test") {
                  return HttpClientResponse.fromWeb(
                    request,
                    Response.json({
                      okay: true,
                      result: cvToHex(Cl.error(Cl.uint(2013))),
                    }),
                  );
                }

                return HttpClientResponse.fromWeb(
                  request,
                  Response.json({ names: [{ full_name: "fresh.btc" }] }),
                );
              }),
            ),
          );

          const summary = yield* enrichAddresses({
            addresses: [ADDR_A, ADDR_B],
            outPath,
            concurrency: 2,
            hiroApiUrl: "https://hiro.test",
            bnsV2ApiUrl: "https://bnsv2.test",
            retrySchedule: instantRetry,
          }).pipe(Effect.provide(clientLayer));

          expect(summary).toEqual({ cached: 1, checked: 1, withNames: 1 });
          expect(requestedUrls).toHaveLength(2);

          const cache = loadBnsCache(outPath);
          expect(cache.get(ADDR_A)).toEqual(["cached.btc"]);
          expect(cache.get(ADDR_B)).toEqual(["fresh.btc"]);
        } finally {
          fs.rmSync(tmpDir, { recursive: true, force: true });
        }
      }),
  );
});

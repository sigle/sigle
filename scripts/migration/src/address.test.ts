import { describe, expect, it } from "vitest";
import {
  b58ToStacksAddress,
  parseGaiaBucketFromAppUrl,
  parseGaiaHubUrl,
} from "./address";

describe("address", () => {
  it("converts a legacy Bitcoin P2PKH identity address to its Stacks mainnet address", () => {
    // Standard known c32check vector: genesis/example Bitcoin address -> Stacks SP address
    expect(b58ToStacksAddress("1123UdC4wF6CZ7Qrhv7cDoaSqTtg7pcVSG")).toMatch(
      /^SP[0-9A-Z]{38,40}$/,
    );
    expect(b58ToStacksAddress("invalid")).toBeNull();
    // Corrupt checksum
    expect(b58ToStacksAddress("1123UdC4wF6CZ7Qrhv7cDoaSqTtg7pcVSH")).toBeNull();
  });

  it("parses both gaia.blockstack.org and gaia.hiro.so hub URLs", () => {
    expect(
      parseGaiaHubUrl(
        "https://gaia.blockstack.org/hub/13FpU9NTUcs1NYbuqQqQS9NhBeGNPkPtPr/photos/abc/Screen%20Shot%202022.png",
      ),
    ).toEqual({
      host: "gaia.blockstack.org",
      bucketId: "13FpU9NTUcs1NYbuqQqQS9NhBeGNPkPtPr",
      relativePath: "photos/abc/Screen Shot 2022.png",
    });

    expect(
      parseGaiaHubUrl(
        "https://gaia.hiro.so/hub/169DVfuD4HCP3ECsGRNo8eeyedpkjEDSMG/photos/img.jpg",
      ),
    ).toEqual({
      host: "gaia.hiro.so",
      bucketId: "169DVfuD4HCP3ECsGRNo8eeyedpkjEDSMG",
      relativePath: "photos/img.jpg",
    });

    expect(parseGaiaHubUrl("https://example.com/image.png")).toBeNull();
  });

  it("extracts app bucket ids from profile.json app URLs", () => {
    expect(
      parseGaiaBucketFromAppUrl(
        "https://gaia.blockstack.org/hub/1FjekDwqQhZJMoAMJnykA69gmr84qAZaDm/",
      ),
    ).toBe("1FjekDwqQhZJMoAMJnykA69gmr84qAZaDm");
    expect(parseGaiaBucketFromAppUrl("https://example.com/")).toBeNull();
  });
});

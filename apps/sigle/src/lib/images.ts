import { parse } from "multiformats/link";
import { env } from "@/env";

export const resolveImageUrl = (
  image: string,
  options: { gateway?: boolean } = {},
) => {
  const lower = image?.toLowerCase();

  if (lower?.startsWith("ipfs://")) {
    let cid = image.slice(7);

    // We convert the CID to a v1 CID if it's a v0 CID so that images can be served by subdomain gateways
    if (cid.startsWith("Qm")) {
      try {
        cid = parse(cid).toV1().toString();
      } catch {
        // Not a valid CID: keep it as written, so the image fails to load
        // instead of the whole page failing to render.
      }
    }

    image =
      options.gateway && env.NEXT_PUBLIC_IPFS_GATEWAY_URL
        ? `${env.NEXT_PUBLIC_IPFS_GATEWAY_URL}/${cid}`
        : `https://ipfs.filebase.io/ipfs/${cid}`;
  } else if (lower?.startsWith("ar://")) {
    image = `${env.NEXT_PUBLIC_ARWEAVE_GATEWAY_URL}/${image.slice(5)}`;
  }

  return image;
};

---
"@sigle/server": patch
---

Arweave uploads no longer carry the `IPFS-CID` tag, which nothing read and anyone can recompute from the data, and OpenTimestamps proofs no longer carry the `Root-TX` tag, which repeated `Original-Tx`. Each post publish uploads 190 fewer bytes.

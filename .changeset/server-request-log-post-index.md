---
"@sigle/server": patch
---

The server no longer writes a log line for every request; Railway's edge logs them, and failed requests are still reported to PostHog. A partial index on the posts that are not hidden serves the public post list and its count, which scanned every post before.

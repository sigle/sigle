---
"@sigle/sigle": patch
---

Render the open graph image of posts in the Docker image. The image reads its fonts from disk at runtime, which Next.js's file tracing doesn't follow, so the standalone server failed every `og:image` request with `ENOENT`.

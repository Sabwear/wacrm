import { defineCloudflareConfig } from "@opennextjs/cloudflare";

export default defineCloudflareConfig({
  // For ISR / R2 incremental caching, create an R2 bucket, add the
  // NEXT_INC_CACHE_R2_BUCKET binding in wrangler.jsonc, and enable:
  // incrementalCache: r2IncrementalCache,
});

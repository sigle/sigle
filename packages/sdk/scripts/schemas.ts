import fs from "node:fs";
import { dirname, join } from "node:path";
import { generatePostJsonSchema } from "./generate-post-json-schema.js";

const outputDir = "jsonschemas";

const schemas = new Map([["posts/1.0.0.json", generatePostJsonSchema]]);

for (const [path, generate] of schemas) {
  const outputFile = join(outputDir, path);

  fs.mkdirSync(dirname(outputFile), { recursive: true });
  fs.writeFileSync(outputFile, JSON.stringify(generate(), null, 2), "utf8");
}

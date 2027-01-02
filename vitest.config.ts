import path from "node:path";
import { defineConfig } from "vitest/config";

const KERN_DIR = path.resolve(import.meta.dirname, "apps/kern");
const PORTAL_DIR = path.resolve(import.meta.dirname, "apps/portal");

export default defineConfig({
  plugins: [
    {
      name: "fachwerk-app-at-alias",
      resolveId(source, importer) {
        if (!source.startsWith("@/") || !importer) return null;
        const absImporter = path.resolve(importer);
        let baseSrc: string | null = null;
        if (absImporter.startsWith(`${PORTAL_DIR}${path.sep}`)) {
          baseSrc = path.join(PORTAL_DIR, "src");
        } else if (absImporter.startsWith(`${KERN_DIR}${path.sep}`)) {
          baseSrc = path.join(KERN_DIR, "src");
        }
        if (!baseSrc) return null;
        return this.resolve(path.join(baseSrc, source.slice(2)), importer, { skipSelf: true });
      },
    },
  ],
  test: {
    environment: "node",
    include: ["packages/**/*.test.ts", "apps/**/*.test.ts"],
    testTimeout: 30000,
  },
});

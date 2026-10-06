import type { NextConfig } from "next";

// Static export: the public sandbox is plain files (GitHub Pages under /projects/terra-climate-twin/demo, or nginx in Docker).
// Built with webpack (`next build --webpack`): the Turbopack production build stalled on this monorepo.
const basePath = process.env.NEXT_PUBLIC_BASE_PATH ?? "";
const config: NextConfig = {
  output: "export",
  basePath,
  trailingSlash: true,
  images: { unoptimized: true },
  transpilePackages: ["@terra/domain", "@terra/motion", "@terra/telemetry", "@terra/sdk"],
  typescript: { ignoreBuildErrors: true }, // type-checked separately by `make typecheck`
  productionBrowserSourceMaps: false,
};
export default config;

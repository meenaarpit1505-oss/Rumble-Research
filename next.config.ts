import path from "path";
import type { NextConfig } from "next";

const root = process.cwd();

const nextConfig: NextConfig = {
  serverExternalPackages: ["cheerio", "rss-parser", "@prisma/client", "prisma"],
  outputFileTracingExcludes: {
    "*": [
      "./node_modules/playwright/**",
      "./node_modules/playwright-core/**",
      "./node_modules/playwright-extra/**",
      "./node_modules/puppeteer-extra-plugin-stealth/**",
      "./node_modules/fluent-ffmpeg/**",
      "./node_modules/@aws-sdk/**",
    ],
  },
  webpack: (config) => {
    config.resolve.alias = {
      ...config.resolve.alias,
      playwright: path.join(root, "lib/stubs/heavy.ts"),
      "playwright-extra": path.join(root, "lib/stubs/heavy.ts"),
      "puppeteer-extra-plugin-stealth": path.join(root, "lib/stubs/heavy.ts"),
      "fluent-ffmpeg": path.join(root, "lib/stubs/ffmpeg.ts"),
    };
    return config;
  },
};

export default nextConfig;

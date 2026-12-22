import path from "path";
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // Explicitly scope tracing root to web/ so dual lockfiles don't warn on Vercel/local builds.
  outputFileTracingRoot: path.join(__dirname),
};

export default nextConfig;

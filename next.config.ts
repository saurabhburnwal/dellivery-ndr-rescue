import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Send metadata in the head for every browser. By default Next.js can stream it into the
  // body, where Chrome does not look for the manifest, so the chat page could not be installed.
  htmlLimitedBots: /.*/,
};

export default nextConfig;

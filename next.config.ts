import type { NextConfig } from "next";
import path from "node:path";

const nextConfig: NextConfig = {
  turbopack: {
    root: path.resolve(__dirname),
  },
  async rewrites() {
    return {
      beforeFiles: [
        {
          source: "/",
          destination: "/runtime-html/home",
        },
      ],
      afterFiles: [
        {
          source: "/projects",
          destination: "/runtime-html/projects",
        },
        {
          source: "/projects/:path*",
          destination: "/runtime-html/projects/:path*",
        },
        {
          source: "/the-studio",
          destination: "/runtime-html/the-studio",
        },
        {
          source: "/the-studio/:path*",
          destination: "/runtime-html/the-studio/:path*",
        },
      ],
    };
  },
};

export default nextConfig;

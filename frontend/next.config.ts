import type { NextConfig } from "next";
import { PHASE_PRODUCTION_BUILD } from "next/constants";









export default function config(phase: string): NextConfig {
  const isBuild = phase === PHASE_PRODUCTION_BUILD;

  return {
    reactStrictMode: true,

    typescript: { ignoreBuildErrors: process.env.SHUZI_SKIP_BUILD_TYPECHECK === "1" },





    compress: true,




    experimental: {


      cpus: Number(process.env.SHUZI_FRONTEND_CPUS) || 4,
      staleTimes: { dynamic: 300 },
      turbopackFileSystemCacheForDev: false,


      ...(!isBuild ? { proxyClientMaxBodySize: 256 * 1024 * 1024 } : {}),
    },



    allowedDevOrigins: ["127.0.0.1", ...(process.env.SHUZI_DEV_ORIGINS?.split(",") ?? [])],

    turbopack: { root: process.cwd() },
    ...(process.env.SHUZI_NEXT_DIST_DIR ? { distDir: process.env.SHUZI_NEXT_DIST_DIR } : {}),




    ...(isBuild
      ? { output: "export" as const }
      : {


          async headers() {
            return [
              {
                source: "/page-kit/fonts/:path*",
                headers: [{ key: "Access-Control-Allow-Origin", value: "*" }],
              },
            ];
          },

          async rewrites() {
            const target = process.env.NEXT_PUBLIC_API_TARGET ?? "http://127.0.0.1:8000";
            const assistant = process.env.ASSISTANT_TARGET ?? "http://127.0.0.1:8001";
            return [

              {
                source: "/api/v1/assistant/:path*",
                destination: `${assistant}/api/v1/assistant/:path*`,
              },
              { source: "/api/:path*", destination: `${target}/api/:path*` },

              ...[
                "oauth-protected-resource",
                "oauth-protected-resource/:path*",
                "oauth-authorization-server",
                "openid-configuration",
              ].map((name) => ({
                source: `/.well-known/${name}`,
                destination: `${target}/.well-known/${name}`,
              })),







              ...(process.env.OFFICE_PRO_TARGET
                ? [
                    {
                      source: "/office-pro/:path*",
                      destination: `${process.env.OFFICE_PRO_TARGET}/office-pro/:path*`,
                    },
                  ]
                : []),
            ];
          },
        }),
  };
}

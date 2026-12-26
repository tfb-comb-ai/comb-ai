import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const root = fileURLToPath(new URL(".", import.meta.url));

export default defineConfig({


  oxc: { jsx: { runtime: "automatic" } },

  resolve: {
    alias: [
      { find: /^@lightdash\/common\/src\/(.*)$/, replacement: root + "lightdash/common/$1" },
      { find: /^@lightdash\/common$/, replacement: root + "lightdash/common/index.ts" },
      { find: /^@lightdash\/formula$/, replacement: root + "lightdash/formula/index.ts" },
      {
        find: /^@sentry\/react$/,
        replacement: root + "lightdash/adapter/shims/packages/sentry-react.tsx",
      },
      {
        find: /^rudder-sdk-js$/,
        replacement: root + "lightdash/adapter/shims/packages/rudder-sdk-js.ts",
      },
      {
        find: /^@shopify\/react-web-worker$/,
        replacement: root + "lightdash/adapter/shims/packages/react-web-worker.ts",
      },
      {
        find: /^@tanstack\/react-query-devtools$/,
        replacement: root + "lightdash/adapter/shims/packages/react-query-devtools.ts",
      },
      {
        find: /^react-leaflet$/,
        replacement: root + "lightdash/adapter/shims/packages/react-leaflet.tsx",
      },

      { find: /^pptxtojson$/, replacement: root + "node_modules/pptxtojson/dist/index.js" },
      { find: "@", replacement: root },
    ],
  },
  test: {
    projects: [
      {
        extends: true,
        test: {
          name: "host",


          include: [
            "lib/**/*.test.ts",
            "*.test.ts",
            "lightdash/tools/**/*.test.ts",
            "lightdash/adapter/**/*.test.ts",
            "ee/**/*.test.ts",
          ],
          environment: "node",


          env: { LANG: "en_US.UTF-8", LC_ALL: "en_US.UTF-8" },
        },
      },
      {
        extends: true,
        test: {


          name: "lightdash-common",

          include: ["lightdash/common/**/*.test.ts", "lightdash/backend/**/*.test.ts"],
          environment: "node",
          globals: true,
          env: { TZ: "UTC", LANG: "en_US.UTF-8", LC_ALL: "en_US.UTF-8", NODE_ENV: "test" },
        },
      },
    ],
  },
});

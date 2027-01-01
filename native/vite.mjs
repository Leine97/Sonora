import { build } from "vite";
import config from "../vite.config.mjs";
await build({
  ...config,
  configFile: false,
  root: "native/reader",
  publicDir: false,
  build: { outDir: "../dist-reader", emptyOutDir: true },
});

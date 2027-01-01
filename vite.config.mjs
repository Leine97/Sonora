import { defineConfig } from "vite";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const pdf = "node_modules/foliate-js/vendor/pdfjs";
export default defineConfig({
  optimizeDeps: { exclude: ["foliate-js"] },
  plugins: [
    {
      name: "sonora-reader",
      enforce: "pre",
      transform(code, id) {
        if (!id.includes("/foliate-js/")) return;
        if (id.endsWith("/paginator.js")) {
          // A tap turns the page via click. Foliate also schedules a swipe snap
          // on touchend, which can load the same adjacent chapter twice and
          // strand its navigation lock when the first iframe is replaced.
          const end = "#onTouchEnd() {";
          if (!code.includes(end) || !code.includes("this.#touchScrolled = true"))
            this.error("Review Foliate touch handling before upgrading");
          code = code.replace(end, end + "\n        if (!this.#touchScrolled) return");
        }
        // Only the parent reader may run scripts. Keep DOM access for text selection.
        if (/\/(paginator|fixed-layout)\.js$/.test(id)) {
          if (!code.includes("allow-same-origin allow-scripts"))
            this.error("Review Foliate frame sandbox before upgrading");
          return code.replaceAll(
            "allow-same-origin allow-scripts",
            "allow-same-origin",
          );
        }
        if (id.endsWith("/pdf.js"))
          return code.replace(
            /^const pdfjsPath = .*$/m,
            'const pdfjsPath = path => new URL("/book-pdf/" + path, location.href).href',
          );
      },
      configureServer(server) {
        server.middlewares.use((req, res, next) => {
          if (req.url?.startsWith("/book-pdf/"))
            req.url = req.url.replace("/book-pdf/", "/" + pdf + "/");
          next();
        });
      },
      generateBundle() {
        for (const name of readdirSync(pdf, { recursive: true })) {
          if (
            !/^(pdf\.worker\.mjs|.*\.css|(?:cmaps|standard_fonts)[\\/].+)$/.test(
              name,
            )
          )
            continue;
          this.emitFile({
            type: "asset",
            fileName: "book-pdf/" + name.replaceAll("\\", "/"),
            source: readFileSync(join(pdf, name)),
          });
        }
      },
    },
  ],
});

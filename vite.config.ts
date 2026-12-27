import { readFile } from "node:fs/promises";
import { fileURLToPath, URL } from "node:url";
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";

function prerenderDevelopment(): Plugin {
  return {
    name: "site-prerender-development",
    apply: "serve",
    configureServer(server) {
      return () => server.middlewares.use(async (request, response, next) => {
        if (request.method !== "GET" || !request.headers.accept?.includes("text/html")) return next();
        const url = request.url ?? "/";
        const pathname = new URL(url.replace(/^\/+/, "/"), "http://localhost").pathname;

        try {
          const { renderPage, routeForPath } = await server.ssrLoadModule("/app/entry-server.tsx");
          const route = routeForPath(pathname);
          const template = await readFile(new URL(route.output, import.meta.url), "utf8");
          const html = await server.transformIndexHtml(url, renderPage(template, pathname));
          response.statusCode = route.path === "/404" ? 404 : 200;
          response.setHeader("Content-Type", "text/html; charset=utf-8");
          response.end(html);
        } catch (error) {
          if (error instanceof Error) server.ssrFixStacktrace(error);
          next(error);
        }
      });
    },
  };
}

function exportStaticPageStyles(): Plugin {
  return {
    name: "site-static-page-styles",
    apply: "build",
    enforce: "post",
    transform(_code, id) {
      if (/\/(plain-page\.module\.css\?static=privacy|not-found\.module\.css\?static=404)$/.test(id)) {
        // Keep the scoped CSS. Route-specific IDs keep Vite from emitting a shared JS wrapper.
        return { code: "", moduleSideEffects: "no-treeshake" };
      }
    },
  };
}

export default defineConfig(({ isSsrBuild }) => ({
  appType: "mpa",
  base: "/",
  define: { "import.meta.env.BUILD_YEAR": JSON.stringify(new Date().getFullYear()) },
  plugins: [react(), prerenderDevelopment(), exportStaticPageStyles()],
  resolve: { alias: { "@": fileURLToPath(new URL("./", import.meta.url)) } },
  build: {
    outDir: isSsrBuild ? ".prerender" : "out",
    emptyOutDir: true,
    copyPublicDir: !isSsrBuild,
    rolldownOptions: isSsrBuild
      ? { output: { entryFileNames: "entry-server.js" } }
      : {
        input: ["index.html", "privacy.html", "404.html"],
        output: {
          codeSplitting: {
            groups: [{ name: "react", test: /node_modules\/(react|react-dom|scheduler)\// }],
          },
        },
      },
  },
}));

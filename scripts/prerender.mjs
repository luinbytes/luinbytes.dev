import { readFile, writeFile } from "node:fs/promises";
import { fillSlot, renderPage, siteRoutes } from "../.prerender/entry-server.js";
import { contentSecurityPolicy } from "./security-policy.mjs";

const outputDirectory = new URL("../out/", import.meta.url);

function orderStyles(html) {
  // Vite can emit shared globals after a page's own stylesheet.
  const globals = html.match(/^ *<link rel="stylesheet" [^>\n]*href="\/assets\/globals-[^"]+\.css"[^>\n]*>\n/m)?.[0];
  return globals
    ? html.replace(globals, "").replace(/^ *<link rel="stylesheet" /m, (link) => globals + link)
    : html;
}

for (const route of siteRoutes) {
  const output = new URL(route.output, outputDirectory);
  const template = await readFile(output, "utf8");
  const html = fillSlot(
    renderPage(orderStyles(template), route.path),
    "<!--app-policy-->",
    `<meta http-equiv="Content-Security-Policy" content="${contentSecurityPolicy}" />`,
  );
  await writeFile(output, html);
}

console.log(`Prerendered ${siteRoutes.length} pages to out.`);

#!/usr/bin/env node

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const projectRoot = fileURLToPath(new URL('..', import.meta.url));
const { siteUrl } = JSON.parse(fs.readFileSync(path.join(projectRoot, 'site.config.json'), 'utf8'));
const outputPath = path.join(projectRoot, 'public/sitemap.xml');

// /privacy is noindex in app/routes.tsx; include it if that changes.
const staticPages = ['', '/moonjump'];

function generateSitemap() {
  const urlElements = staticPages.map(url => {
    return `  <url>
    <loc>${siteUrl}${url}</loc>
    <changefreq>weekly</changefreq>
    <priority>0.6</priority>
  </url>`;
  }).join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urlElements}
</urlset>`;
}

const sitemap = generateSitemap();
fs.writeFileSync(outputPath, sitemap);

console.log(`Generated sitemap with ${staticPages.length} URLs to ${outputPath}`);

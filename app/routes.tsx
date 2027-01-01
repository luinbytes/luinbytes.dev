import type { ComponentType } from "react";
import siteConfig from "@/site.config.json";
import Home from "./page";
import PrivacyPage from "./privacy/page";
import MoonjumpPage from "./moonjump/page";
import NotFound from "./not-found";

type RouteMetadata = {
  title: string;
  socialTitle: string;
  description: string;
  canonical: string;
  noindex?: boolean;
  card?: { image: string; imageAlt: string };
};

export type SiteRoute = {
  path: "/" | "/privacy" | "/moonjump" | "/404";
  output: "index.html" | "privacy.html" | "moonjump.html" | "404.html";
  Component: ComponentType;
  metadata: RouteMetadata;
};

const shareCard = {
  image: `${siteConfig.siteUrl}/share-cards/luinbytes-dev-ridge.png`,
  imageAlt: "Lu over dithered mountains at dusk. Linux, Android and Rust software.",
};

const description = "Lu builds Linux, Android and Rust software. Projects, GitHub activity and contact links.";
// Dusk background in dark mode, Dawn in light mode.
const themeColor = { light: "#eadcea", dark: "#090122" };

const homeMetadata: RouteMetadata = {
  title: "Lu",
  socialTitle: "Lu",
  description,
  canonical: siteConfig.siteUrl,
};

const notFoundRoute: SiteRoute = {
  path: "/404",
  output: "404.html",
  Component: NotFound,
  metadata: { ...homeMetadata, title: "Not found | Lu", noindex: true },
};

export const siteRoutes: readonly SiteRoute[] = [
  { path: "/", output: "index.html", Component: Home, metadata: homeMetadata },
  {
    path: "/privacy",
    output: "privacy.html",
    Component: PrivacyPage,
    metadata: {
      title: "Privacy Policy | Lu",
      socialTitle: "Privacy Policy",
      description: "Privacy policy for Lu's personal software on luinbytes.dev.",
      canonical: `${siteConfig.siteUrl}/privacy`,
      noindex: true,
    },
  },
  {
    path: "/moonjump",
    output: "moonjump.html",
    Component: MoonjumpPage,
    metadata: {
      title: "Moonjump | Lu",
      socialTitle: "Moonjump",
      description: "A cheat menu that opens inside your 3DS game. Free, open source, and made for Luma3DS.",
      canonical: `${siteConfig.siteUrl}/moonjump`,
      card: {
        image: `${siteConfig.siteUrl}/share-cards/moonjump.png`,
        imageAlt: "Moonjump's menu on both 3DS screens, with two Mario Kart 7 cheats switched on.",
      },
    },
  },
  notFoundRoute,
];

export function routeForPath(pathname: string): SiteRoute {
  const path = pathname.replace(/\/+$/, "") || "/";
  return siteRoutes.find((route) => route.path === path || `/${route.output}` === path) ?? notFoundRoute;
}

export function RouteHead({ route }: { route: SiteRoute }) {
  const metadata = route.metadata;
  const card = metadata.card ?? shareCard;

  return (
    <>
      <title>{metadata.title}</title>
      <meta name="description" content={metadata.description} />
      <meta name="color-scheme" content="light dark" />
      <meta name="theme-color" media="(prefers-color-scheme: light)" content={themeColor.light} />
      <meta name="theme-color" media="(prefers-color-scheme: dark)" content={themeColor.dark} />
      {metadata.noindex && <meta name="robots" content="noindex" />}
      <link rel="canonical" href={metadata.canonical} />
      <meta property="og:type" content="website" />
      <meta property="og:locale" content="en_GB" />
      <meta property="og:url" content={metadata.canonical} />
      <meta property="og:title" content={metadata.socialTitle} />
      <meta property="og:description" content={metadata.description} />
      <meta property="og:site_name" content="Luinbytes" />
      <meta property="og:image" content={card.image} />
      <meta property="og:image:width" content="1200" />
      <meta property="og:image:height" content="630" />
      <meta property="og:image:type" content="image/png" />
      <meta property="og:image:alt" content={card.imageAlt} />
      <meta name="twitter:card" content="summary_large_image" />
      <meta name="twitter:title" content={metadata.socialTitle} />
      <meta name="twitter:description" content={metadata.description} />
      <meta name="twitter:creator" content="@x6c75" />
      <meta name="twitter:image" content={card.image} />
      <meta name="twitter:image:alt" content={card.imageAlt} />
    </>
  );
}

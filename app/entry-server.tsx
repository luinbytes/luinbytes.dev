import { renderToStaticMarkup, renderToString } from "react-dom/server";
import { App } from "./app";
import { RouteHead, routeForPath, siteRoutes } from "./routes";

export { routeForPath, siteRoutes };

/** Puts `html` in place of `slot`. A replacement callback keeps `$$`, `$&` and friends in `html` literal. */
export const fillSlot = (template: string, slot: string, html: string) => template.replace(slot, () => html);

export function renderPage(template: string, pathname: string): string {
  const route = routeForPath(pathname);
  const head = fillSlot(template, "<!--app-head-->", renderToStaticMarkup(<RouteHead route={route} />));
  return fillSlot(head, "<!--app-html-->", renderToString(<App Page={route.Component} />));
}

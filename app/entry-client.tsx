import "./globals.css";
import { hydrateRoot } from "react-dom/client";
import Home from "./page";

const root = document.getElementById("root");
if (!root) throw new Error("The page is missing its React root.");

hydrateRoot(root, <Home />);

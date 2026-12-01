/** The UI window's page: mounts the shell frame into #root. Styles come from ui.css (look/). */
import { createRoot } from "react-dom/client";
import { App } from "./shell/App.js";
import { MenuBar } from "./shell/MenuBar.js";

const root = document.getElementById("root");
if (root) createRoot(root).render(<App menuBar={<MenuBar />} />);

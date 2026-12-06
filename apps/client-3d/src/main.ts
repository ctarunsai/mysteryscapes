import "@fontsource/eb-garamond/500.css";
import "@fontsource/eb-garamond/700.css";
import "@fontsource/inter/400.css";
import "@fontsource/inter/600.css";
import "@fontsource/special-elite/400.css";
import "@fontsource/caveat/500.css";
import "./style.css";
import { installErrorHandlers } from "./errors";

installErrorHandlers();
import { App } from "./ui/app";
import { createAdManager } from "./ads";

const ads = createAdManager();
void ads.init();
new App(document.getElementById("app")!, ads);

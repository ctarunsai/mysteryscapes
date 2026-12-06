import "@fontsource/cinzel/600.css";
import "@fontsource/cinzel/700.css";
import "@fontsource/cormorant-garamond/500.css";
import "@fontsource/cormorant-garamond/600.css";
import "@fontsource/cormorant-garamond/500-italic.css";
import "@fontsource/source-sans-3/400.css";
import "@fontsource/source-sans-3/600.css";
import "@fontsource/caveat/500.css";
import "@fontsource/caveat/700.css";
import "@fontsource/special-elite/400.css";
import "./style.css";
import { App } from "./ui/app";
import { createAdManager } from "./ads";

const ads = createAdManager();
void ads.init();
new App(document.getElementById("app")!, ads);

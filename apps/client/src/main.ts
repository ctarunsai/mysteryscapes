import "./style.css";
import { App } from "./ui/app";
import { createAdManager } from "./ads";

const ads = createAdManager();
void ads.init();
new App(document.getElementById("app")!, ads);

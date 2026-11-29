import { App } from "./app";

// react-dom 18 (UMD, carregado do cdnjs) expõe createRoot no global ReactDOM
const DOM = (window as unknown as { ReactDOM: typeof import("react-dom/client") }).ReactDOM;
const root = document.getElementById("root");
if (root) DOM.createRoot(root).render(<App />);
import "./lib/html-design";

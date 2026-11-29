import { createRoot } from "react-dom/client";
import App from "./App";
import "./style.css";

document.documentElement.classList.add("dark");
if (location.pathname === "/output") document.documentElement.classList.add("output-page");
const root = document.getElementById("root");
if (!root) throw new Error("页面缺少根节点");
createRoot(root).render(<App />);

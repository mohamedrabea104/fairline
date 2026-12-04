import "./polyfills";
import "./styles.css";

const rootElement = document.getElementById("root");
if (!rootElement) throw new Error("Missing #root element");

// Dynamic import keeps Buffer polyfill ahead of Solana/Anchor modules.
const [{ default: App }, { createRoot }, { StrictMode }] = await Promise.all([
  import("./App"),
  import("react-dom/client"),
  import("react"),
]);

createRoot(rootElement).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

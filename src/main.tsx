import ReactDOM from "react-dom/client";
import App from "./App";
import "./styles.css";

// No <StrictMode>: editors own CodeMirror views and clean up (and may delete blank notes) on unmount.
ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(<App />);

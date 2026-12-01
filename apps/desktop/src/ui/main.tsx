/** The UI window's page: mounts the app into #root. */
import { createRoot } from "react-dom/client";

function App() {
  return <div>Kinetic</div>;
}

const root = document.getElementById("root");
if (root) createRoot(root).render(<App />);

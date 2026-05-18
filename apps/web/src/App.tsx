import { Topbar } from "./components/Topbar";
import { Sidebar } from "./components/Sidebar";
import { Results } from "./components/Results";
import { Toasts } from "./components/Toasts";

export default function App() {
  return (
    <>
      <Topbar />
      <div className="app">
        <Sidebar />
        <Results />
      </div>
      <Toasts />
    </>
  );
}

import { Topbar } from "./components/Topbar";
import { Sidebar } from "./components/Sidebar";
import { Results } from "./components/Results";

export default function App() {
  return (
    <>
      <Topbar />
      <div className="app">
        <Sidebar />
        <Results />
      </div>
    </>
  );
}

// SAMPLES ONLY (not for merge): the real home page in a memory router, with Built for whole API suites set to sample a or b
// (or today's design, #now) from the page's hash, so the owner can compare the designs in context.
import React, { useEffect, useState } from "react";
import ReactDOM from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import "@fontsource/dm-sans/400.css";
import "@fontsource/dm-sans/500.css";
import "@fontsource/dm-sans/600.css";
import "@fontsource/dm-sans/700.css";
import "@fontsource/jetbrains-mono/400.css";
import "@fontsource/jetbrains-mono/500.css";
import "@fontsource/jetbrains-mono/600.css";
import "./index.css";
import { ThemeProvider } from "@/components/ui/theme-provider";
import AppLayout from "@/components/layout/AppLayout";
import Home from "@/pages/Home";

const keyFromHash = () => (["a", "b", "now"].includes(location.hash.slice(1)) ? location.hash.slice(1) : "a");

function Samples() {
  const [key, setKey] = useState(keyFromHash);
  useEffect(() => {
    const onHash = () => setKey(keyFromHash());
    addEventListener("hashchange", onHash);
    return () => removeEventListener("hashchange", onHash);
  }, []);
  useEffect(() => {
    // Open on the section, so the sample is what's on screen first.
    const t = setTimeout(() => document.getElementById("highlights-heading")?.scrollIntoView({ block: "start" }), 400);
    return () => clearTimeout(t);
  }, [key]);
  return (
    <MemoryRouter key={key} initialEntries={[`/?suites=${key}`]}>
      <ThemeProvider attribute="class" defaultTheme="light" storageKey="suites-samples-theme">
        <AppLayout>
          <Home />
        </AppLayout>
      </ThemeProvider>
    </MemoryRouter>
  );
}

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <Samples />
  </React.StrictMode>
);

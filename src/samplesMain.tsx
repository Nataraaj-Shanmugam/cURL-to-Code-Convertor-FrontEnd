// SAMPLES ONLY (not for merge): the real home page in a memory router, with How It Works set to sample a, b or c
// from the page's #a / #b / #c, so the owner can compare the three designs in context.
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

const keyFromHash = () => (["a", "b", "c", "d", "e"].includes(location.hash.slice(1)) ? location.hash.slice(1) : "d");

function Samples() {
  const [key, setKey] = useState(keyFromHash);
  useEffect(() => {
    const onHash = () => setKey(keyFromHash());
    addEventListener("hashchange", onHash);
    return () => removeEventListener("hashchange", onHash);
  }, []);
  useEffect(() => {
    // Open on the section, so the sample is what's on screen first.
    const t = setTimeout(() => document.getElementById("how-it-works")?.scrollIntoView({ block: "start" }), 400);
    return () => clearTimeout(t);
  }, [key]);
  return (
    <MemoryRouter key={key} initialEntries={[`/?hiw=${key}`]}>
      <ThemeProvider attribute="class" defaultTheme="light" storageKey="hiw-samples-theme">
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

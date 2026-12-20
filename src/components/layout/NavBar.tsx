import { Link, useLocation } from "react-router-dom";
import { useTheme } from "@/components/ui/theme-provider";
import { Moon, Sun, Code2, Menu, X, ArrowUpRight, Github, UserRound } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useEffect, useState } from "react";
import { GITHUB_URL, PORTFOLIO_URL } from "@/constants/links";

/** Outside the app, so they open in a new tab: the developer's portfolio and the source on GitHub. */
const externalLinks = [
  { href: PORTFOLIO_URL, label: "Developer", detail: "portfolio", icon: UserRound },
  { href: GITHUB_URL, label: "GitHub", detail: "", icon: Github },
];

const navLinks = [
  { path: "/", label: "Home" },
  { path: "/playground", label: "Playground" },
  { path: "/docs", label: "Docs" },
  { path: "/feedback", label: "Feedback" },
];

export default function NavBar() {
  const { resolvedTheme, setTheme } = useTheme();
  const location = useLocation();
  const [mounted, setMounted] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    setMobileOpen(false);
  }, [location.pathname]);

  const toggleTheme = () => setTheme(resolvedTheme === "light" ? "dark" : "light");

  return (
    <header className="border-b border-border sticky top-0 z-30 bg-background/95 backdrop-blur-md">
      <div className="container mx-auto flex items-center justify-between py-3 px-4">
        {/* Logo */}
        <Link to="/" className="flex items-center gap-2.5 group">
          <div className="w-9 h-9 bg-primary rounded-lg flex items-center justify-center shadow-md shadow-primary/20 group-hover:shadow-primary/40 transition-shadow">
            <Code2 className="w-5 h-5 text-primary-foreground" strokeWidth={2.5} />
          </div>
          <span className="text-lg font-bold font-mono text-foreground">
            Curl Craft<span className="text-primary"> Assured</span>
          </span>
        </Link>

        {/* Desktop Nav */}
        <nav className="hidden md:flex items-center gap-4 lg:gap-6">
          {navLinks.map(({ path, label }) => (
            <Link
              key={path}
              to={path}
              className={`text-sm font-medium transition-colors relative py-1 ${
                location.pathname === path
                  ? "text-primary"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              {label}
              {location.pathname === path && (
                <span className="absolute bottom-0 left-0 right-0 h-0.5 bg-primary rounded-full translate-y-[calc(100%+0.75rem)]"></span>
              )}
            </Link>
          ))}

          {/* Icons only on tablet widths (768-1023px), where the words don't fit beside the logo. */}
          {externalLinks.map(({ href, label, detail, icon: Icon }) => (
            <a
              key={label}
              href={href}
              target="_blank"
              rel="noopener noreferrer"
              title={detail ? `${label} ${detail}` : label}
              className="inline-flex items-center gap-1 py-1 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground"
            >
              <Icon className="h-4 w-4 lg:hidden" aria-hidden="true" />
              <span className="sr-only lg:not-sr-only">{label}</span>{" "}
              <span className="sr-only">{detail ? `${detail} ` : ""}(opens in a new tab)</span>
              <ArrowUpRight className="hidden h-3.5 w-3.5 lg:block" aria-hidden="true" />
            </a>
          ))}

          {mounted && (
            <Button
              variant="ghost"
              size="icon"
              onClick={toggleTheme}
              className="ml-2 hover:bg-accent"
              aria-label="Toggle theme"
            >
              <Sun className="h-4 w-4 rotate-0 scale-100 transition-transform duration-300 dark:-rotate-90 dark:scale-0" />
              <Moon className="absolute h-4 w-4 rotate-90 scale-0 transition-transform duration-300 dark:rotate-0 dark:scale-100" />
            </Button>
          )}
        </nav>

        {/* Mobile Controls */}
        <div className="flex items-center gap-2 md:hidden">
          {mounted && (
            <Button variant="ghost" size="icon" onClick={toggleTheme} aria-label="Toggle theme">
              <Sun className="h-4 w-4 rotate-0 scale-100 transition-transform duration-300 dark:-rotate-90 dark:scale-0" />
              <Moon className="absolute h-4 w-4 rotate-90 scale-0 transition-transform duration-300 dark:rotate-0 dark:scale-100" />
            </Button>
          )}
          <Button
            variant="ghost"
            size="icon"
            onClick={() => setMobileOpen(!mobileOpen)}
            aria-label="Toggle menu"
          >
            {mobileOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </Button>
        </div>
      </div>

      {/* Mobile Menu */}
      {mobileOpen && (
        <nav className="md:hidden border-t border-border bg-background px-4 py-3 space-y-1">
          {navLinks.map(({ path, label }) => (
            <Link
              key={path}
              to={path}
              className={`block px-3 py-2 rounded-md text-sm font-medium transition-colors ${
                location.pathname === path
                  ? "bg-accent text-primary"
                  : "text-muted-foreground hover:text-foreground hover:bg-accent/50"
              }`}
            >
              {label}
            </Link>
          ))}
          {externalLinks.map(({ href, label, detail }) => (
            <a
              key={label}
              href={href}
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center gap-1 px-3 py-2 rounded-md text-sm font-medium text-muted-foreground hover:text-foreground hover:bg-accent/50"
            >
              {label}
              <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="sr-only">{detail ? ` ${detail}` : ""} (opens in a new tab)</span>
            </a>
          ))}
        </nav>
      )}
    </header>
  );
}

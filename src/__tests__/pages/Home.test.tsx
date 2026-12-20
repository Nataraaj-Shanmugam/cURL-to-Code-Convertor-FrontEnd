import { describe, it, expect, vi } from "vitest";
import { fireEvent, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderWithProviders } from "../test-utils";
import Home from "@/pages/Home";

// The Powerful Features line on show: every line stays in the panel, only the current one isn't hidden.
const shownLine = () =>
  screen.getByRole("tabpanel").querySelector('p:not([aria-hidden="true"])')?.textContent ?? "";

const mockNavigate = vi.fn();
vi.mock("react-router-dom", async () => {
  const actual = await vi.importActual("react-router-dom");
  return {
    ...actual,
    useNavigate: () => mockNavigate,
  };
});

describe("Home Page", () => {
  const user = userEvent.setup();

  beforeEach(() => {
    mockNavigate.mockClear();
  });

  describe("rendering", () => {
    it("should render the hero section with app name", () => {
      renderWithProviders(<Home />);

      expect(screen.getByText("Curl Craft")).toBeInTheDocument();
      expect(screen.getByText("Assured")).toBeInTheDocument();
    });

    it("should render the tagline", () => {
      renderWithProviders(<Home />);

      expect(
        screen.getByText(/Turn cURL commands into ready-to-run API tests/)
      ).toBeInTheDocument();
    });

    it("should render Get Started button", () => {
      renderWithProviders(<Home />);

      expect(screen.getByText("Get Started")).toBeInTheDocument();
    });

    it("shows Powerful Features as seven tabs beside one window, the first picked", async () => {
      renderWithProviders(<Home />);

      // The features window loads just after the first paint.
      const list = await screen.findByRole("tablist", { name: "Powerful Features" });
      const tabs = within(list).getAllByRole("tab");
      expect(tabs.map((t) => t.textContent)).toEqual([
        "Smart parsing",
        "Secrets kept out",
        "Visual editor",
        "JSON body editor",
        "Ready-to-run tests",
        "Class or method, with POJOs",
        "Build files included",
      ]);
      expect(tabs[0]).toHaveAttribute("aria-selected", "true");
      expect(shownLine()).toMatch(/get method, URL, headers and body/);
    });

    it("drops the static editor block: the hero animation shows the editor step", async () => {
      renderWithProviders(<Home />);
      expect(screen.queryByText("Curl Craft Assured: editor")).not.toBeInTheDocument();
      expect(screen.queryByRole("heading", { name: "What the editor looks like" })).toBeNull();
      for (const step of ["Paste cURL", "Edit the request", "Get the test"]) {
        expect((await screen.findAllByText(step)).length).toBeGreaterThan(0);
      }
    });

    it("should render How It Works section with 4 steps", async () => {
      renderWithProviders(<Home />);

      expect(screen.getByText("How It Works")).toBeInTheDocument();
      // The ring loads just after the first paint.
      expect(await screen.findByText("Paste your cURL command")).toBeInTheDocument();
      expect(screen.getByText("Review & Edit")).toBeInTheDocument();
      expect(screen.getByText("Configure Generation")).toBeInTheDocument();
      expect(screen.getByText("Export Code")).toBeInTheDocument();
    });

    it("drops What You Can Do; its POJO, class or method, and JSON export items live in Powerful Features", async () => {
      renderWithProviders(<Home />);

      expect(screen.queryByText("What You Can Do")).not.toBeInTheDocument();
      expect(screen.queryByText(/All HTTP methods/)).not.toBeInTheDocument();
      const list = await screen.findByRole("tablist", { name: "Powerful Features" });
      const pojo = within(list).getByRole("tab", { name: "Class or method, with POJOs" });
      fireEvent.click(pojo);
      expect(shownLine()).toMatch(/a full class or just the method, with Lombok POJOs/);
      fireEvent.click(within(list).getByRole("tab", { name: "Visual editor" }));
      expect(shownLine()).toMatch(/export it all to JSON/);
    });

    it("shows the 3D highlights for many APIs, five languages and one-click download", async () => {
      renderWithProviders(<Home />);

      expect(
        screen.getByRole("heading", { level: 2, name: "Built for whole API suites" })
      ).toBeInTheDocument();
      // The tiles load after the first paint.
      expect(await screen.findByText("Many APIs at once")).toBeInTheDocument();
      expect(screen.getByText("Five languages")).toBeInTheDocument();
      expect(screen.getByText("One-click download")).toBeInTheDocument();
    });

    it("keeps the 3D pictures away from screen readers", async () => {
      const { container } = renderWithProviders(<Home />);
      await screen.findByText("Many APIs at once");
      await screen.findByRole("list", { name: "How It Works" });
      // The How It Works ring is 3D too, but its cards' text is the section's content, so it stays readable.
      const steps = screen.getByRole("list", { name: "How It Works" });
      const pictures = [...container.querySelectorAll('[class*="preserve-3d"]')].filter(
        (el) => el !== steps && !steps.contains(el)
      );
      expect(pictures.length).toBeGreaterThan(0);
      pictures.forEach((el) => expect(el.closest('[aria-hidden="true"]')).not.toBeNull());
    });

    it("shows How It Works as a ring of four steps, each step's text readable", async () => {
      renderWithProviders(<Home />);
      const steps = await screen.findByRole("list", { name: "How It Works" });
      expect(
        within(steps)
          .getAllByRole("heading", { level: 3 })
          .map((h) => h.textContent)
      ).toEqual([
        "Paste your cURL command",
        "Review & Edit",
        "Configure Generation",
        "Export Code",
      ]);
      expect(steps.closest('[aria-hidden="true"]')).toBeNull();
    });

    it("should render CTA section", () => {
      renderWithProviders(<Home />);

      expect(screen.getByText("Ready to Transform Your Testing Workflow?")).toBeInTheDocument();
      expect(screen.getByText("Open Playground")).toBeInTheDocument();
    });

    it("should render terminal preview in hero", () => {
      renderWithProviders(<Home />);

      expect(screen.getByText("terminal")).toBeInTheDocument();
    });
  });

  describe("documentation link (QR-9)", () => {
    it("opens the in-app docs page, in the same tab", () => {
      renderWithProviders(<Home />);
      const link = screen.getByRole("link", { name: /Documentation/ });
      expect(link).toHaveAttribute("href", "/docs");
      expect(link).not.toHaveAttribute("target");
    });
  });

  describe("navigation", () => {
    it("should navigate to playground on Get Started click", async () => {
      renderWithProviders(<Home />);

      const getStartedButton = screen.getByText("Get Started");
      await user.click(getStartedButton);

      expect(mockNavigate).toHaveBeenCalledWith("/playground");
    });

    it("should navigate to playground on Open Playground click", async () => {
      renderWithProviders(<Home />);

      const openPlaygroundButton = screen.getByText("Open Playground");
      await user.click(openPlaygroundButton);

      expect(mockNavigate).toHaveBeenCalledWith("/playground");
    });
  });
});

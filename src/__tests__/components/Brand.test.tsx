import { describe, expect, it } from "vitest";
import { screen } from "@testing-library/react";
import { renderWithProviders } from "../test-utils";
import Footer from "@/components/layout/Footer";
import NavBar from "@/components/layout/NavBar";

describe("brand name in UI chrome", () => {
  it("NavBar logo reads Curl Craft Assured", () => {
    renderWithProviders(<NavBar />);
    expect(screen.getByRole("banner")).toHaveTextContent("Curl Craft Assured");
  });

  it("Footer copyright reads Curl Craft Assured", () => {
    renderWithProviders(<Footer />);
    expect(screen.getByText(/Curl Craft Assured$/)).toBeInTheDocument();
  });
});

import { describe, it, expect, vi } from "vitest";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderWithProviders } from "../test-utils";
import ExamplesPicker from "@/components/features/curl/ExamplesPicker";
import { EXAMPLE_CURLS } from "@/constants/curl";

describe("ExamplesPicker", () => {
  it("shows every example as a chip with its method and name", () => {
    renderWithProviders(<ExamplesPicker onUse={() => {}} />);
    const list = screen.getByRole("list", { name: "Example commands" });
    const chips = within(list).getAllByRole("button");
    expect(chips).toHaveLength(EXAMPLE_CURLS.length);
    EXAMPLE_CURLS.forEach((example, i) => {
      expect(chips[i]).toHaveTextContent(example.label);
      expect(chips[i]).toHaveTextContent(example.method);
      // The full command is in the tooltip; the input shows it once chosen.
      expect(chips[i]).toHaveAttribute("title", example.curl);
      expect(chips[i]).toHaveAttribute("aria-pressed", "false");
    });
  });

  it("hands over the full command in one tap", async () => {
    const user = userEvent.setup();
    const onUse = vi.fn();
    renderWithProviders(<ExamplesPicker onUse={onUse} />);
    const example = EXAMPLE_CURLS[1]!;
    await user.click(screen.getByRole("button", { name: new RegExp(`${example.label}$`) }));
    expect(onUse).toHaveBeenCalledWith(example.curl);
  });

  it("marks the example that is already in the input", () => {
    const loaded = EXAMPLE_CURLS[2]!;
    renderWithProviders(<ExamplesPicker onUse={() => {}} loadedCurls={[loaded.curl]} />);
    expect(screen.getByRole("button", { name: new RegExp(`${loaded.label}$`) })).toHaveAttribute(
      "aria-pressed",
      "true"
    );
    expect(screen.getAllByRole("button", { pressed: true })).toHaveLength(1);
  });

  it("marks every example that is in a box, with several boxes", () => {
    const [a, b] = [EXAMPLE_CURLS[0]!, EXAMPLE_CURLS[3]!];
    renderWithProviders(<ExamplesPicker onUse={() => {}} loadedCurls={[a.curl, b.curl]} />);
    expect(screen.getAllByRole("button", { pressed: true })).toHaveLength(2);
  });
});

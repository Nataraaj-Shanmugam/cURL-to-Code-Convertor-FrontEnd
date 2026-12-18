import { describe, it, expect, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import ExamplesPicker from "@/components/features/curl/ExamplesPicker";
import { EXAMPLE_CURLS } from "@/constants/curl";

describe("ExamplesPicker", () => {
  const user = userEvent.setup();

  it("lists every example and previews the first one in full", () => {
    render(<ExamplesPicker onUse={vi.fn()} />);
    const list = screen.getByRole("list", { name: "Example commands" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(EXAMPLE_CURLS.length);
    expect(within(list).getByRole("button", { name: /GET Request/ })).toHaveAttribute(
      "aria-current",
      "true"
    );
    const preview = screen.getByLabelText("Full cURL command");
    expect(preview).toHaveTextContent("https://jsonplaceholder.typicode.com/posts/1");
    expect(preview).toHaveTextContent('-H "Accept: application/json"');
    expect(screen.getByText("jsonplaceholder.typicode.com")).toBeInTheDocument();
    expect(screen.getByText("/posts/1")).toBeInTheDocument();
  });

  it("previews another example when it is chosen, without using it", async () => {
    const onUse = vi.fn();
    render(<ExamplesPicker onUse={onUse} />);
    await user.click(screen.getByText("Query Parameters"));
    expect(screen.getByLabelText("Full cURL command")).toHaveTextContent(
      "search?q=test&page=1&limit=10"
    );
    expect(screen.getByText("/search?q=test&page=1&limit=10")).toBeInTheDocument();
    expect(screen.getByText("api.example.com")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Query Parameters/ })).toHaveAttribute(
      "aria-current",
      "true"
    );
    expect(screen.getByRole("button", { name: /GET Request/ })).not.toHaveAttribute("aria-current");
    expect(onUse).not.toHaveBeenCalled();
  });

  it("passes the unformatted command to onUse", async () => {
    const onUse = vi.fn();
    render(<ExamplesPicker onUse={onUse} />);
    await user.click(screen.getByText("Form Data Upload"));
    await user.click(screen.getByRole("button", { name: "Use this example" }));
    const form = EXAMPLE_CURLS.find((e) => e.label === "Form Data Upload")!;
    expect(onUse).toHaveBeenCalledTimes(1);
    expect(onUse).toHaveBeenCalledWith(form.curl);
  });
});

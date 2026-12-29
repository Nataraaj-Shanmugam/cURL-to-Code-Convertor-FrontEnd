import { describe, it, expect, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderWithProviders } from "../test-utils";
import CurlPlayground from "@/components/features/curl/CurlPlayground";

// Mock useNavigate
const mockNavigate = vi.fn();
vi.mock("react-router-dom", async () => {
  const actual = await vi.importActual("react-router-dom");
  return {
    ...actual,
    useNavigate: () => mockNavigate,
  };
});

/** Examples are chips: one tap puts the command in the input. */
async function useExample(user: ReturnType<typeof userEvent.setup>, label: string) {
  await user.click(screen.getByRole("button", { name: new RegExp(`${label}$`) }));
}

describe("CurlPlayground", () => {
  const user = userEvent.setup();

  beforeEach(() => {
    mockNavigate.mockClear();
  });

  describe("data notice", () => {
    it("says the cURL stays in the browser and is kept only for the session", () => {
      renderWithProviders(<CurlPlayground />);
      const notice = screen.getByTestId("curl-data-notice");
      expect(notice).toHaveTextContent(/never leaves your browser/i);
      expect(notice).toHaveTextContent(/kept only for your browser session/i);
      expect(notice).not.toHaveTextContent(/backend|server/i);
    });

    it("parses with no network call", async () => {
      const fetchSpy = vi.spyOn(globalThis, "fetch");
      renderWithProviders(<CurlPlayground />);
      await user.type(screen.getByRole("textbox"), "curl https://api.example.com/users");
      await user.click(screen.getByRole("button", { name: /Parse cURL/ }));
      expect(mockNavigate).toHaveBeenCalledWith("/editor", expect.anything());
      expect(fetchSpy).not.toHaveBeenCalled();
      fetchSpy.mockRestore();
    });

    it("does not write the pasted cURL to either storage", async () => {
      localStorage.clear();
      sessionStorage.clear();
      renderWithProviders(<CurlPlayground />);
      await user.click(screen.getByRole("textbox"));
      await user.paste(
        "curl https://api.example.com -H 'Authorization: Bearer playground-secret-1'"
      );
      expect(JSON.stringify({ ...localStorage, ...sessionStorage })).not.toContain(
        "playground-secret-1"
      );
    });
  });

  describe("examples and Copy (QR-7)", () => {
    it.each([
      ["PUT with XML Body", /-X PUT .*application\/xml.* -d '<user><name>Jane Doe<\/name>/],
      [
        "Nested JSON Body",
        /-d '\{"person": \{"name": "Jane", "age": 28, "city": \{"city": "Chennai"/,
      ],
      ["Form Data Upload", /-F "file=@document\.pdf" -F "category=documents"/],
      ["Query Parameters", /search\?q=test&page=1&limit=10/],
    ])("offers the %s example and fills the input with it", async (label, expected) => {
      renderWithProviders(<CurlPlayground />);
      await useExample(user, label);
      expect((screen.getByRole("textbox") as HTMLTextAreaElement).value).toMatch(expected);
    });

    it("shows a line count and a Copy button once there is a command, and copies it", async () => {
      renderWithProviders(<CurlPlayground />);
      expect(screen.queryByRole("button", { name: /^Copy cURL command/ })).not.toBeInTheDocument();
      expect(screen.queryByTestId("line-count")).not.toBeInTheDocument();

      await user.click(screen.getByRole("textbox"));
      await user.paste('curl https://a.test\n  -H "Accept: application/json"\n  -d x');
      expect(screen.getByTestId("line-count")).toHaveTextContent("3 lines");

      await user.click(screen.getByRole("button", { name: "Copy cURL command" }));
      expect(await navigator.clipboard.readText()).toBe(
        'curl https://a.test\n  -H "Accept: application/json"\n  -d x'
      );
    });
  });

  describe("Report this cURL (QR-6)", () => {
    it("offers a link to /feedback next to a parse error", async () => {
      renderWithProviders(<CurlPlayground />);
      await user.click(screen.getByRole("textbox"));
      await user.paste("curl -H 'Authorization: Bearer tok-12345678'");
      await user.click(screen.getByText("Parse cURL").closest("button")!);

      expect(await screen.findByText("No URL found in cURL command")).toBeInTheDocument();
      expect(screen.getByRole("link", { name: "Report this cURL" })).toHaveAttribute(
        "href",
        "/feedback"
      );
    });

    it("does not offer it when there is no error", () => {
      renderWithProviders(<CurlPlayground />);
      expect(screen.queryByRole("link", { name: "Report this cURL" })).not.toBeInTheDocument();
    });
  });

  describe("labels (QU-10)", () => {
    it("names the textarea with a visible <label>, and numbers the inputs in batch mode", async () => {
      renderWithProviders(<CurlPlayground />);
      const textarea = screen.getByRole("textbox", { name: "cURL command" });
      const label = document.querySelector(`label[for="${textarea.id}"]`);
      expect(label).toHaveTextContent("cURL command");
      // The placeholder is an example, not the name, and no longer the faint /50 tint.
      expect(textarea.className).not.toMatch(/placeholder:text-muted-foreground\/\d+/);

      await user.click(screen.getByText("Add another cURL"));
      expect(screen.getByRole("textbox", { name: "cURL command 1" })).toBeInTheDocument();
      expect(screen.getByRole("textbox", { name: "cURL command 2" })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Remove cURL command 2" })).toBeInTheDocument();
    });
  });

  describe("rendering", () => {
    it("should render the playground header", () => {
      renderWithProviders(<CurlPlayground />);

      expect(screen.getByText("cURL Playground")).toBeInTheDocument();
      expect(screen.getByText(/Paste a cURL command/)).toBeInTheDocument();
    });

    it("should render the textarea with placeholder", () => {
      renderWithProviders(<CurlPlayground />);

      const textarea = screen.getByRole("textbox");
      expect(textarea).toBeInTheDocument();
      expect(textarea).toHaveAttribute("spellcheck", "false");
    });

    it("should render Parse and Reset buttons", () => {
      renderWithProviders(<CurlPlayground />);

      expect(screen.getByText("Parse cURL")).toBeInTheDocument();
      expect(screen.getByText("Reset")).toBeInTheDocument();
    });

    it("should render example cURL commands when textarea is empty", () => {
      renderWithProviders(<CurlPlayground />);

      expect(screen.getByText("Start from an example")).toBeInTheDocument();
      expect(screen.getByText("GET Request")).toBeInTheDocument();
      expect(screen.getByText("POST with JSON Body")).toBeInTheDocument();
      expect(screen.getByText("With Auth Header")).toBeInTheDocument();
      expect(screen.getByText("PUT Update Resource")).toBeInTheDocument();
      expect(screen.getByText("DELETE Request")).toBeInTheDocument();
      expect(screen.getByText("PATCH Partial Update")).toBeInTheDocument();
    });

    it("should render terminal-style header with colored dots", () => {
      renderWithProviders(<CurlPlayground />);

      expect(screen.getByText("cURL command")).toBeInTheDocument();
    });
  });

  describe("user interactions", () => {
    it("should update textarea value when user types", async () => {
      renderWithProviders(<CurlPlayground />);

      const textarea = screen.getByRole("textbox");
      await user.type(textarea, "curl https://api.com");

      expect(textarea).toHaveValue("curl https://api.com");
    });

    it("should hide examples when textarea has content", async () => {
      renderWithProviders(<CurlPlayground />);

      const textarea = screen.getByRole("textbox");
      await user.type(textarea, "curl https://api.com");

      expect(screen.queryByText("Start from an example")).not.toBeInTheDocument();
    });

    it("should populate textarea when clicking an example", async () => {
      renderWithProviders(<CurlPlayground />);

      await useExample(user, "GET Request");

      const textarea = screen.getByRole("textbox") as HTMLTextAreaElement;
      expect(textarea.value).toContain("GET");
    });

    it("should disable Parse button when textarea is empty", () => {
      renderWithProviders(<CurlPlayground />);

      const parseButton = screen.getByText("Parse cURL").closest("button");
      expect(parseButton).toBeDisabled();
    });

    it("should enable Parse button when textarea has content", async () => {
      renderWithProviders(<CurlPlayground />);

      const textarea = screen.getByRole("textbox");
      await user.type(textarea, "curl https://api.com");

      const parseButton = screen.getByText("Parse cURL").closest("button");
      expect(parseButton).not.toBeDisabled();
    });

    it("should disable Reset button when textarea is empty", () => {
      renderWithProviders(<CurlPlayground />);

      const resetButton = screen.getByText("Reset").closest("button");
      expect(resetButton).toBeDisabled();
    });

    it("should clear textarea on reset", async () => {
      renderWithProviders(<CurlPlayground />);

      const textarea = screen.getByRole("textbox");
      await user.type(textarea, "curl https://api.com");
      expect(textarea).toHaveValue("curl https://api.com");

      const resetButton = screen.getByText("Reset").closest("button")!;
      await user.click(resetButton);

      expect(textarea).toHaveValue("");
    });
  });

  describe("multi-entry and example templates", () => {
    const addEntryButtonText = "Add another cURL";

    const clickAddEntry = async () => {
      await user.click(screen.getByText(addEntryButtonText));
    };

    it("should keep templates visible after selecting one example in multi-mode (bug fix)", async () => {
      renderWithProviders(<CurlPlayground />);

      // Add a second entry: it becomes the box being worked in.
      await clickAddEntry();
      expect(screen.getAllByRole("textbox")).toHaveLength(2);
      expect(screen.getByText("Start from an example")).toBeInTheDocument();
      expect(screen.getByText("Examples go here")).toBeInTheDocument();

      await useExample(user, "GET Request");

      // The example went into the new (second) box; the first stays empty and the list stays.
      const textareas = screen.getAllByRole("textbox") as HTMLTextAreaElement[];
      expect(textareas[0].value).toBe("");
      expect(textareas[1].value).toContain("GET");
      expect(screen.getByText("Start from an example")).toBeInTheDocument();
    });

    it("should fill the first empty entry, not always the first entry (smart fill)", async () => {
      renderWithProviders(<CurlPlayground />);

      // Add a second entry
      await clickAddEntry();

      // Manually type into the first textarea
      const textareas = screen.getAllByRole("textbox");
      await user.type(textareas[0], "curl https://manual.com");

      // Click an example — should fill the second (first empty) entry
      await useExample(user, "POST with JSON Body");

      const updatedTextareas = screen.getAllByRole("textbox") as HTMLTextAreaElement[];
      expect(updatedTextareas[0].value).toBe("curl https://manual.com");
      expect(updatedTextareas[1].value).toContain("POST");
    });

    it("updates the box being worked in from the second box on, as with one box (reported bug)", async () => {
      renderWithProviders(<CurlPlayground />);
      // His flow: an example in command 1, Add another cURL, pick "With Auth Header", then change it to PUT.
      await useExample(user, "GET Request");
      await clickAddEntry();
      await useExample(user, "With Auth Header");
      await useExample(user, "PUT Update Resource");

      const boxes = screen.getAllByRole("textbox") as HTMLTextAreaElement[];
      expect(boxes).toHaveLength(2);
      expect(boxes[0]!.value).toContain("posts/1");
      expect(boxes[1]!.value).toContain("curl -X PUT");
      expect(screen.getByText("Start from an example")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: /PUT Update Resource$/ })).toHaveAttribute(
        "aria-pressed",
        "true"
      );
      expect(screen.getByRole("button", { name: /With Auth Header$/ })).toHaveAttribute(
        "aria-pressed",
        "false"
      );

      // Clicking into command 1 makes it the one being worked in: the next pick replaces its example.
      await user.click(boxes[0]!);
      await useExample(user, "DELETE Request");
      const after = screen.getAllByRole("textbox") as HTMLTextAreaElement[];
      expect(after).toHaveLength(2);
      expect(after[0]!.value).toContain("curl -X DELETE");
      expect(after[1]!.value).toContain("curl -X PUT");

      // Picking an example that is already in a box changes nothing.
      await useExample(user, "PUT Update Resource");
      expect(screen.getAllByRole("textbox")).toHaveLength(2);

      // The Examples button can close the list.
      await user.click(screen.getByRole("button", { name: "Examples" }));
      expect(screen.queryByText("Start from an example")).not.toBeInTheDocument();
    });

    it("lets keyboard users target an earlier box: tabbing through later boxes doesn't move the target", async () => {
      renderWithProviders(<CurlPlayground />);
      await useExample(user, "GET Request");
      await clickAddEntry();
      await useExample(user, "PUT Update Resource");
      const boxes = screen.getAllByRole("textbox") as HTMLTextAreaElement[];
      const header = (box: HTMLElement) => box.closest(".rounded-lg")!;
      expect(within(header(boxes[1]!) as HTMLElement).getByText("Examples go here")).toBeInTheDocument();

      // Into command 1 from the keyboard; an editing key there (an arrow) makes it the box being worked in.
      boxes[0]!.focus();
      await user.keyboard("{ArrowRight}");
      expect(within(header(boxes[0]!) as HTMLElement).getByText("Examples go here")).toBeInTheDocument();
      // Tab on through command 2 to the DELETE example: the target stays on command 1.
      const deleteChip = screen.getByRole("button", { name: /DELETE Request$/ });
      for (let i = 0; i < 20 && document.activeElement !== deleteChip; i++) {
        await user.tab();
      }
      expect(document.activeElement).toBe(deleteChip);
      expect(within(header(boxes[0]!) as HTMLElement).getByText("Examples go here")).toBeInTheDocument();
      await user.keyboard("{Enter}");
      const after = screen.getAllByRole("textbox") as HTMLTextAreaElement[];
      expect(after).toHaveLength(2);
      expect(after[1]!.value).toContain("curl -X PUT");
      expect(after[0]!.value).toContain("curl -X DELETE");
      expect(screen.getByTestId("pick-note").textContent).toMatch(/put in cURL command 1\s*$/);
    });

    it("keeps the target after a tap on a chosen example, survives removing the target box, and says when a pick adds a box", async () => {
      renderWithProviders(<CurlPlayground />);
      await useExample(user, "GET Request");
      await clickAddEntry();
      // A stray tap on the chosen GET leaves the empty command 2 as the target.
      await useExample(user, "GET Request");
      await useExample(user, "PUT Update Resource");
      let boxes = screen.getAllByRole("textbox") as HTMLTextAreaElement[];
      expect(boxes[0]!.value).toContain("posts/1");
      expect(boxes[1]!.value).toContain("curl -X PUT");

      // Remove the target box: the next pick falls back to command 1's untouched example and swaps it.
      await user.click(screen.getByRole("button", { name: "Remove cURL command 2" }));
      expect(screen.getAllByRole("textbox")).toHaveLength(1);
      await useExample(user, "With Auth Header");
      boxes = screen.getAllByRole("textbox") as HTMLTextAreaElement[];
      expect(boxes).toHaveLength(1);
      expect(boxes[0]!.value).toContain("Authorization");

      // Both boxes typed in: no box is marked, and the list says the next pick adds a command.
      await clickAddEntry();
      boxes = screen.getAllByRole("textbox") as HTMLTextAreaElement[];
      await user.type(boxes[0]!, " -v");
      await user.type(boxes[1]!, "curl https://a.test");
      // The list is still open from the earlier picks.
      expect(screen.getByText("Start from an example")).toBeInTheDocument();
      expect(screen.queryByText("Examples go here")).not.toBeInTheDocument();
      expect(screen.getByText(/the next one adds a new command/)).toBeInTheDocument();
      await useExample(user, "DELETE Request");
      expect(screen.getAllByRole("textbox")).toHaveLength(3);
      expect(screen.getByTestId("pick-note").textContent).toMatch(/added as cURL command 3\s*$/);
    });

    it("clicking into a typed box to read it doesn't make the next pick add a box while an example box is left", async () => {
      renderWithProviders(<CurlPlayground />);
      const first = screen.getAllByRole("textbox")[0]!;
      await user.type(first, "curl https://mine.test");
      await clickAddEntry();
      await useExample(user, "With Auth Header");
      // Back into command 1 to read it, with a click and an arrow key.
      await user.click(screen.getAllByRole("textbox")[0]!);
      await user.keyboard("{ArrowDown}");
      expect(screen.queryByText(/the next one adds a new command/)).not.toBeInTheDocument();
      await useExample(user, "PUT Update Resource");
      const boxes = screen.getAllByRole("textbox") as HTMLTextAreaElement[];
      expect(boxes).toHaveLength(2);
      expect(boxes[0]!.value).toBe("curl https://mine.test");
      expect(boxes[1]!.value).toContain("curl -X PUT");
      expect(screen.getByTestId("pick-note").textContent).toMatch(/^PUT Update Resource put in cURL command 2/);
      // A pick that's already in a box says so, and saying it twice is a new text each time.
      await useExample(user, "PUT Update Resource");
      const once = screen.getByTestId("pick-note").textContent;
      expect(once).toMatch(/is already in cURL command 2/);
      await useExample(user, "PUT Update Resource");
      expect(screen.getByTestId("pick-note").textContent).not.toBe(once);
      // Reset clears it.
      await user.click(screen.getByRole("button", { name: /reset/i }));
      expect(screen.getByTestId("pick-note").textContent).toBe("");
    });

    it("shows no target mark with one box, or once the list is closed", async () => {
      renderWithProviders(<CurlPlayground />);
      await useExample(user, "GET Request");
      expect(screen.queryByText("Examples go here")).not.toBeInTheDocument();
      await clickAddEntry();
      await user.type(screen.getAllByRole("textbox")[1]!, "curl https://a.test");
      // No box is empty and no pick opened the list in multi-mode, so the list is closed.
      expect(screen.queryByText("Start from an example")).not.toBeInTheDocument();
      expect(screen.queryByText("Examples go here")).not.toBeInTheDocument();
    });

    it("lets the Examples button close the list once every box is filled, and shows it again for an empty box", async () => {
      renderWithProviders(<CurlPlayground />);
      await clickAddEntry();
      await useExample(user, "GET Request");
      await useExample(user, "DELETE Request");

      // Editing both makes them the user's commands; the list stays as the picks left it, until closed.
      const textareas = screen.getAllByRole("textbox");
      await user.type(textareas[0]!, " -v");
      await user.type(textareas[1]!, " -v");
      expect(screen.getByText("Start from an example")).toBeInTheDocument();
      await user.click(screen.getByRole("button", { name: "Examples" }));
      expect(screen.queryByText("Start from an example")).not.toBeInTheDocument();

      // An empty box brings it back.
      await user.clear(textareas[0]!);
      expect(screen.getByText("Start from an example")).toBeInTheDocument();
      await user.type(textareas[0]!, "curl https://a.test");
      expect(screen.queryByText("Start from an example")).not.toBeInTheDocument();
      await clickAddEntry();
      expect(screen.getByText("Start from an example")).toBeInTheDocument();
    });

    it("keeps the examples open after one is used, marks it, and hides them once it is edited", async () => {
      renderWithProviders(<CurlPlayground />);
      expect(screen.getAllByRole("textbox")).toHaveLength(1);

      await useExample(user, "GET Request");

      // Still open so a wrong pick can be swapped; the loaded one is marked and can't be used twice.
      expect(screen.getByText("Start from an example")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: /GET Request$/ })).toHaveAttribute(
        "aria-pressed",
        "true"
      );

      // Once the user edits it, it is their command: the list closes.
      await user.type(screen.getByRole("textbox"), " -v");
      expect(screen.queryByText("Start from an example")).not.toBeInTheDocument();
    });

    it("never overwrites a typed command: the pick goes to the first empty box instead", async () => {
      renderWithProviders(<CurlPlayground />);

      // Create 3 entries and type into the middle one, which becomes the box being worked in.
      await clickAddEntry();
      await clickAddEntry();
      const textareas = screen.getAllByRole("textbox");
      await user.type(textareas[1], "curl https://middle.com");

      // The middle box holds the user's own command, so the example goes to the first empty box.
      await useExample(user, "GET Request");
      let updated = screen.getAllByRole("textbox") as HTMLTextAreaElement[];
      expect(updated[0].value).toContain("GET");
      expect(updated[1].value).toBe("curl https://middle.com");
      expect(updated[2].value).toBe("");

      // That box is now the one being worked in, so another pick replaces its example.
      await useExample(user, "DELETE Request");
      updated = screen.getAllByRole("textbox") as HTMLTextAreaElement[];
      expect(updated[0].value).toContain("DELETE");
      expect(updated[1].value).toBe("curl https://middle.com");
      expect(updated[2].value).toBe("");
    });

    it("should collapse to single empty entry with templates visible on reset", async () => {
      renderWithProviders(<CurlPlayground />);

      // Create 3 entries and fill some
      await clickAddEntry();
      await clickAddEntry();
      await useExample(user, "GET Request");
      await useExample(user, "POST with JSON Body");

      // Reset
      const resetButton = screen.getByText("Reset").closest("button")!;
      await user.click(resetButton);

      // Should have 1 empty textarea
      const textareas = screen.getAllByRole("textbox");
      expect(textareas).toHaveLength(1);
      expect(textareas[0]).toHaveValue("");

      // Templates should be visible
      expect(screen.getByText("Start from an example")).toBeInTheDocument();
    });

    it("should parse every entry and navigate to batch-editor with the parsed items", async () => {
      renderWithProviders(<CurlPlayground />);

      await clickAddEntry();

      const textareas = screen.getAllByRole("textbox");
      await user.type(textareas[0], "curl https://first.com");
      await user.type(textareas[1], "curl https://second.com");

      // In multi mode, button should say "Parse All"
      const parseButton = screen.getByText(/Parse All/).closest("button")!;
      await user.click(parseButton);

      await waitFor(() => {
        expect(mockNavigate).toHaveBeenCalledWith("/batch-editor", {
          state: {
            items: [
              {
                id: expect.any(String),
                parsed: expect.objectContaining({ method: "GET", base_url: "https://first.com" }),
                originalCurl: "curl https://first.com",
              },
              {
                id: expect.any(String),
                parsed: expect.objectContaining({ method: "GET", base_url: "https://second.com" }),
                originalCurl: "curl https://second.com",
              },
            ],
            failures: [],
          },
        });
      });
    });

    it("should show correct filled count in Parse All button", async () => {
      renderWithProviders(<CurlPlayground />);

      await clickAddEntry();
      await clickAddEntry();

      // Fill only 2 of 3 entries
      const textareas = screen.getAllByRole("textbox");
      await user.type(textareas[0], "curl https://a.com");
      await user.type(textareas[2], "curl https://c.com");

      expect(screen.getByText("Parse All (2)")).toBeInTheDocument();
    });

    it("should show correct entry count in multi-mode header", async () => {
      renderWithProviders(<CurlPlayground />);

      await clickAddEntry();
      await clickAddEntry();
      // Blank inputs are not commands: the header counts what Parse All will send (D-15).
      expect(screen.getByText("0 of 3 commands filled")).toBeInTheDocument();

      // Remove one entry using the X button
      const removeButtons = screen.getAllByTitle("Remove this cURL");
      await user.click(removeButtons[0]);

      expect(screen.getByText("0 of 2 commands filled")).toBeInTheDocument();
    });

    it("should not show remove button when only one entry exists", () => {
      renderWithProviders(<CurlPlayground />);

      expect(screen.queryByTitle("Remove this cURL")).not.toBeInTheDocument();
    });

    it("should keep templates visible when adding entries while all are empty", async () => {
      renderWithProviders(<CurlPlayground />);

      expect(screen.getByText("Start from an example")).toBeInTheDocument();

      await clickAddEntry();
      expect(screen.getByText("Start from an example")).toBeInTheDocument();

      await clickAddEntry();
      expect(screen.getByText("Start from an example")).toBeInTheDocument();

      expect(screen.getAllByRole("textbox")).toHaveLength(3);
    });
  });

  describe("batch parsing (Parse All)", () => {
    const fillEntries = async (values: string[]) => {
      for (let i = 1; i < values.length; i++) {
        await user.click(screen.getByText("Add another cURL"));
      }
      const textareas = screen.getAllByRole("textbox");
      for (let i = 0; i < values.length; i++) {
        if (values[i]) await user.type(textareas[i], values[i]);
      }
    };

    it("routes one filled entry plus one blank entry to the single editor", async () => {
      renderWithProviders(<CurlPlayground />);
      await fillEntries(["curl https://api.com/solo", ""]);

      // Only one command is filled, so this is a single parse, not "Parse All".
      expect(screen.queryByText(/Parse All/)).not.toBeInTheDocument();
      await user.click(screen.getByText("Parse cURL").closest("button")!);

      await waitFor(() => {
        expect(mockNavigate).toHaveBeenCalledWith("/editor", {
          state: expect.objectContaining({ originalCurl: "curl https://api.com/solo" }),
        });
      });
      expect(mockNavigate).not.toHaveBeenCalledWith("/batch-editor", expect.anything());
    });

    it("parses the filled entry even when it is not the first one", async () => {
      renderWithProviders(<CurlPlayground />);
      await fillEntries(["", "curl https://api.com/second"]);

      await user.click(screen.getByText("Parse cURL").closest("button")!);

      await waitFor(() => {
        expect(mockNavigate).toHaveBeenCalledWith("/editor", {
          state: expect.objectContaining({ originalCurl: "curl https://api.com/second" }),
        });
      });
    });

    it("ignores blank entries between filled ones and reports positions as the user sees them", async () => {
      renderWithProviders(<CurlPlayground />);
      await fillEntries(["curl https://api.com/a", "", "curl -X bad"]);

      await user.click(screen.getByText("Parse All (2)").closest("button")!);

      await waitFor(() => {
        expect(mockNavigate).toHaveBeenCalledWith("/batch-editor", {
          state: {
            items: [expect.objectContaining({ originalCurl: "curl https://api.com/a" })],
            // The failing command is the third input box, i.e. index 2.
            failures: [{ index: 2, curl: "curl -X bad", message: "No URL found in cURL command" }],
          },
        });
      });
    });

    it("keeps the commands that parsed when another one fails", async () => {
      renderWithProviders(<CurlPlayground />);
      await fillEntries(["curl https://api.com/a", "curl broken", "curl https://api.com/c"]);

      await user.click(screen.getByText("Parse All (3)").closest("button")!);

      await waitFor(() => expect(mockNavigate).toHaveBeenCalled());
      const [path, options] = mockNavigate.mock.calls[0];
      expect(path).toBe("/batch-editor");
      expect(options.state.items.map((i: { originalCurl: string }) => i.originalCurl)).toEqual([
        "curl https://api.com/a",
        "curl https://api.com/c",
      ]);
      expect(options.state.failures).toHaveLength(1);
      expect(options.state.failures[0]).toMatchObject({
        index: 1,
        message: "No URL found in cURL command",
      });
    });

    it("stays on the playground and flags each command when none parse", async () => {
      renderWithProviders(<CurlPlayground />);
      await fillEntries(["curl bad1", "curl bad2"]);

      await user.click(screen.getByText("Parse All (2)").closest("button")!);

      expect(
        await screen.findByText("None of the 2 cURL commands could be parsed.")
      ).toBeInTheDocument();
      expect(screen.getByText(/cURL command 1: No URL found/)).toBeInTheDocument();
      expect(screen.getByText(/cURL command 2: No URL found/)).toBeInTheDocument();
      expect(mockNavigate).not.toHaveBeenCalled();

      // Editing a command clears only that command's error.
      await user.type(screen.getAllByRole("textbox")[0], " ");
      expect(screen.queryByText(/cURL command 1: No URL found/)).not.toBeInTheDocument();
      expect(screen.getByText(/cURL command 2: No URL found/)).toBeInTheDocument();
    });
  });

  describe("parse flow (in the browser)", () => {
    it("parses and navigates to the editor on success", async () => {
      renderWithProviders(<CurlPlayground />);

      const textarea = screen.getByRole("textbox");
      await user.type(
        textarea,
        'curl -X POST "https://api.example.com/users" -H "Content-Type: application/json"'
      );
      await user.click(screen.getByText("Parse cURL").closest("button")!);

      expect(mockNavigate).toHaveBeenCalledWith("/editor", {
        state: expect.objectContaining({
          parsed: expect.objectContaining({
            method: "POST",
            base_url: "https://api.example.com",
            endpoint: "/users",
          }),
          originalCurl:
            'curl -X POST "https://api.example.com/users" -H "Content-Type: application/json"',
        }),
      });
    });

    it("shows the parser's message when the command does not parse, and keeps Parse enabled", async () => {
      renderWithProviders(<CurlPlayground />);
      await user.type(screen.getByRole("textbox"), "invalid-curl-garbage");
      await user.click(screen.getByRole("button", { name: /Parse cURL/ }));

      expect(screen.getByText("No URL found in cURL command")).toBeInTheDocument();
      expect(mockNavigate).not.toHaveBeenCalled();
      expect(screen.getByRole("button", { name: /Parse cURL/ })).toBeEnabled();
    });

    it("reports an unclosed quote", async () => {
      renderWithProviders(<CurlPlayground />);
      await user.click(screen.getByRole("textbox"));
      await user.paste("curl 'https://a.example");
      await user.click(screen.getByRole("button", { name: /Parse cURL/ }));

      expect(screen.getByText("Failed to tokenize cURL command")).toBeInTheDocument();
    });

    it("clears the error when the user types after an error", async () => {
      renderWithProviders(<CurlPlayground />);

      const textarea = screen.getByRole("textbox");
      await user.type(textarea, "invalid-curl-garbage");
      await user.click(screen.getByText("Parse cURL").closest("button")!);
      expect(screen.getByText("No URL found in cURL command")).toBeInTheDocument();

      await user.clear(textarea);
      await user.type(textarea, "curl https://api.com");

      expect(screen.queryByText("No URL found in cURL command")).not.toBeInTheDocument();
    });
  });

  describe("examples menu", () => {
    it("keeps the examples one click away once a command is typed", async () => {
      renderWithProviders(<CurlPlayground />);
      expect(screen.queryByRole("button", { name: "Examples" })).not.toBeInTheDocument();
      await user.type(screen.getByRole("textbox"), "curl https://api.com");
      const menu = screen.getByRole("button", { name: "Examples" });
      expect(menu).toHaveAttribute("aria-expanded", "false");
      await user.click(menu);
      expect(menu).toHaveAttribute("aria-expanded", "true");
      expect(screen.getByText("Start from an example")).toBeInTheDocument();
      await user.click(menu);
      expect(screen.queryByText("Start from an example")).not.toBeInTheDocument();
    });

    it("adds an example as another command instead of replacing what was typed", async () => {
      renderWithProviders(<CurlPlayground />);
      await user.type(screen.getByRole("textbox"), "curl https://api.com");
      await user.click(screen.getByRole("button", { name: "Examples" }));
      await useExample(user, "GET Request");
      const boxes = screen.getAllByRole("textbox");
      expect(boxes).toHaveLength(2);
      expect(boxes[0]).toHaveValue("curl https://api.com");
      expect((boxes[1] as HTMLTextAreaElement).value).toContain(
        "jsonplaceholder.typicode.com/posts/1"
      );
      // The new box is the one being worked in: a second pick replaces its example, not the typed command.
      expect(screen.getByText("Start from an example")).toBeInTheDocument();
      await useExample(user, "DELETE Request");
      const after = screen.getAllByRole("textbox") as HTMLTextAreaElement[];
      expect(after).toHaveLength(2);
      expect(after[0]).toHaveValue("curl https://api.com");
      expect(after[1]!.value).toContain("curl -X DELETE");
      const toggle = screen.getByRole("button", { name: "Examples" });
      expect(toggle).toHaveAttribute("aria-expanded", "true");
      await user.click(toggle);
      expect(screen.queryByText("Start from an example")).not.toBeInTheDocument();
    });

    it("swaps one untouched example for another without reopening the list", async () => {
      renderWithProviders(<CurlPlayground />);
      await useExample(user, "GET Request");
      await useExample(user, "DELETE Request");
      const boxes = screen.getAllByRole("textbox");
      expect(boxes).toHaveLength(1);
      expect((boxes[0] as HTMLTextAreaElement).value).toContain("curl -X DELETE");
    });

    it("shows the shortcut with Ctrl off a Mac", () => {
      renderWithProviders(<CurlPlayground />);
      expect(screen.getByLabelText("Keyboard shortcut: Control plus Enter")).toHaveTextContent(
        "Ctrl"
      );
    });
  });
});

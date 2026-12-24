/** The pencil on an object or list of the body (BUG-1 of 3.2.0: it opened no editor). */
import { describe, expect, it } from "vitest";
import { fireEvent, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import ParsedCurlEditor from "@/components/features/curl/ParsedCurlEditor";
import { MASK } from "@/lib/utils/redaction";
import type { ParsedCurl } from "@/types/curl";
import { render } from "../test-utils";

const PASSWORD = "hunter2-hunter2";
const parsed: ParsedCurl = {
  method: "POST",
  base_url: "https://api.example.com",
  endpoint: "/users",
  headers: { "Content-Type": "application/json" },
  data: {
    address: { city: "Chennai", pin: "600001" },
    tags: ["a", "b"],
    login: { name: "ann", password: PASSWORD },
  },
};

const user = userEvent.setup();
const open = async (name: string) => {
  render(<ParsedCurlEditor initialData={parsed} />);
  await user.click(await screen.findByRole("button", { name: `Edit ${name}` }));
  return screen.getByRole<HTMLTextAreaElement>("textbox", { name: `Value of ${name}` });
};
const save = (name: string) => screen.getByRole("button", { name: `Save ${name}` });

describe("editing a whole object or list of the body", () => {
  it("opens a list as JSON and saves it as a list", async () => {
    const box = await open("tags");
    expect(JSON.parse(box.value)).toEqual(["a", "b"]);
    fireEvent.change(box, { target: { value: '["a", {"b": 2}]' } });
    await user.click(save("tags"));
    expect(screen.queryByRole("textbox", { name: "Value of tags" })).not.toBeInTheDocument();
    expect(screen.getByText("Array[2]")).toBeInTheDocument();
    expect(screen.getByText("Object{1}")).toBeInTheDocument();
  });

  it.each([
    ['["a"', "This is not valid JSON"],
    ["[12345678901234567890]", "Saving would change what you typed"],
  ])("does not save %s, and says why", async (text, message) => {
    const box = await open("tags");
    fireEvent.change(box, { target: { value: text } });
    expect(screen.getByRole("alert")).toHaveTextContent(message);
    expect(box).toHaveAccessibleDescription(expect.stringContaining(message));
    expect(save("tags")).toBeDisabled();
    fireEvent.change(box, { target: { value: '["c"]' } });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    await user.click(save("tags"));
    expect(screen.getByText("Array[1]")).toBeInTheDocument();
  });

  it("keeps a secret masked, and the box read-only, until it is revealed", async () => {
    const box = await open("login");
    expect(box.value).toContain(MASK);
    expect(document.body.innerHTML).not.toContain(PASSWORD);
    expect(box).toHaveAttribute("readonly");
    await user.click(screen.getByRole("button", { name: "Reveal value of login" }));
    expect(JSON.parse(box.value)).toEqual({ name: "ann", password: PASSWORD });
    fireEvent.change(box, { target: { value: box.value.replace("ann", "bob") } });
    await user.click(save("login"));
    expect(screen.getByText('"bob"')).toBeInTheDocument();
    expect(document.body.textContent).not.toContain(PASSWORD);
  });

  it("masks a secret in text that is not valid JSON too", async () => {
    const box = await open("login");
    const reveal = screen.getByRole("button", { name: "Reveal value of login" });
    await user.click(reveal);
    fireEvent.change(box, { target: { value: `{"password": "${PASSWORD}"` } });
    await user.click(reveal);
    expect(box.value).not.toContain(PASSWORD);
  });
});

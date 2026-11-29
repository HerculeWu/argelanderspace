/**
 * The "pick another card" row of the panel (restored from the old format's edit tests): by default it lists only the cards one
 * layer away in the link's direction, "Show all" lifts that and puts the near group first, an empty near group shows all by
 * itself, a role the pair already has is not offered, and the near count is said in the direction's own words.
 */
import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import i18n from "../src/i18n";
import { ArgumentPicker } from "../src/argument/ArgumentPicker";
import { chooseOption, selectOptionValues } from "./select-helpers";

beforeEach(() => void i18n.changeLanguage("en"));
afterEach(cleanup);

const near = [{ id: "a", title: "Near A" }, { id: "b", title: "Near B" }];
const all = [...near, { id: "c", title: "Far C" }];
const picker = (over: Partial<React.ComponentProps<typeof ArgumentPicker>> = {}) => {
  const onPick = vi.fn();
  const view = render(
    <ArgumentPicker near={near} all={all} nearLabel="One layer below" countLabel={(n) => `${n} one layer below`} roleName={(r) => r} onPick={onPick} uiKey="grounds" {...over} />
  );
  const root = view.container.querySelector<HTMLElement>('[data-ui="argument-picker-select"]')!;
  return { ...view, onPick, root, box: view.container.querySelector<HTMLElement>('[data-ui="argument-picker"]')! };
};

describe("ArgumentPicker", () => {
  it("lists only the near cards by default, says how many in its own words, and Show all puts the near group first", () => {
    const { root, box, container } = picker({ countLabel: (n) => `${n} one layer above` });
    expect(box.getAttribute("data-scope")).toBe("near");
    expect(selectOptionValues(root)).toEqual(["", "a", "b"]);
    expect(container.textContent).toContain("2 one layer above");
    fireEvent.click(container.querySelector('[data-ui="argument-picker-show-all"]')!);
    expect(box.getAttribute("data-scope")).toBe("all");
    expect(selectOptionValues(root)).toEqual(["", "a", "b", "c"]);
  });

  it("an empty near group shows all by itself and the toggle is off", () => {
    const { root, box, container } = picker({ near: [] });
    expect(box.getAttribute("data-scope")).toBe("all");
    expect(selectOptionValues(root)).toEqual(["", "a", "b", "c"]);
    expect(container.querySelector<HTMLInputElement>('[data-ui="argument-picker-show-all"]')!.disabled).toBe(true);
  });

  it("picking reports the card and the role, then clears; a role the pair already has is not offered", () => {
    const { root, container, onPick } = picker({ withRole: true, disabledFor: (id, role) => id === "a" && role === "grounds" });
    const add = container.querySelector<HTMLButtonElement>('[data-ui="add-picked-argument"]')!;
    expect(add.disabled).toBe(true);
    chooseOption(root, "a");
    expect(add.disabled).toBe(true); // grounds is the default role and "a" has it
    chooseOption(container.querySelector('[data-ui="argument-picker-role"]')!, "warrant");
    expect(add.disabled).toBe(false);
    fireEvent.click(add);
    expect(onPick).toHaveBeenCalledWith("a", "warrant");
    expect(add.disabled).toBe(true);
  });
});

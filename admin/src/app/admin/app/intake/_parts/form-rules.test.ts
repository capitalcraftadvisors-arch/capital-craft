import { describe, expect, it } from "vitest";
import { OTHER_BRAND } from "@/lib/creditfair-fields";
import { brandOtherFlag, cfAnswerPatch } from "./form-rules";
import { BRANDS_AT, BRAND_TURNS, SCRIPT, brandsAgain, brandsDone, resumeBrandsFirst } from "./script";

const turn = (id: string) => SCRIPT.find((t) => t.id === id)!;

describe("a brand picked as Other", () => {
  it("leaves the brand empty and asks its name next; the word Other is never kept", () => {
    const patch = cfAnswerPatch("panel_brand", OTHER_BRAND, { panel_brand: "Waaree" });
    expect(patch).toMatchObject({ panel_brand: "", [brandOtherFlag("panel_brand")]: "1" });
    const f = { panel_brand: OTHER_BRAND, ...patch };
    expect(f.panel_brand).toBe("");
    expect(turn("panel_brand_other").when?.(f)).toBe(true);
    expect(turn("inverter_brand_other").when?.(f)).toBe(false);
  });

  it("a listed brand is kept and its name isn't asked", () => {
    const patch = cfAnswerPatch("inverter_brand", "Havells", { [brandOtherFlag("inverter_brand")]: "1" });
    expect(patch).toEqual({ [brandOtherFlag("inverter_brand")]: "" });
    expect(turn("inverter_brand_other").when?.({ inverter_brand: "Havells", ...patch })).toBe(false);
  });

  it("the typed name isn't the word Other", () => {
    expect(turn("panel_brand_other").validate?.(OTHER_BRAND)).toBe("Enter the brand name.");
    expect(turn("panel_brand_other").validate?.("")).toBeNull();
    expect(turn("panel_brand_other").validate?.("Rayzon")).toBeNull();
  });
});

describe("a team chat saved before the brand turns came", () => {
  const at = SCRIPT.findIndex((t) => t.id === "consent");

  it("asks the brands first, then goes back to the turn it stopped on", () => {
    expect(SCRIPT[BRANDS_AT].id).toBe("panel_brand");
    expect(resumeBrandsFirst(undefined, at, {})).toBe("consent");
    const end = SCRIPT.findIndex((t) => t.id === "inverter_brand_other");
    expect(brandsDone(end, { _resume_at: "consent" })).toBeNull();
    expect(brandsDone(end + 1, { _resume_at: "consent" })).toBe(at);
    expect(brandsDone(end + 1, {})).toBeNull();
    expect(brandsDone(at + 1, { _resume_at: "consent" })).toBe(at + 1);
  });

  it("is left alone with a saved turn id, before the brands, or after the loan configuration", () => {
    expect(resumeBrandsFirst("consent", at, {})).toBeNull();
    expect(resumeBrandsFirst(undefined, SCRIPT.findIndex((t) => t.id === "quotation"), {})).toBeNull();
    expect(resumeBrandsFirst(undefined, SCRIPT.findIndex((t) => t.id === "edit_borrower_email"), {})).toBeNull();
    expect(resumeBrandsFirst(undefined, at, { panel_brand: "Waaree", inverter_brand: "Havells" })).toBeNull();
  });
});

describe("a quotation replaced (✎) once the brands were asked", () => {
  const at = SCRIPT.findIndex((t) => t.id === "consent");
  const before = { panel_brand: "Waaree", inverter_brand: "Havells" };

  it("asks the brands again when its read changed one, then comes back", () => {
    expect(BRAND_TURNS).toEqual(["panel_brand", "panel_brand_other", "inverter_brand", "inverter_brand_other"]);
    expect(brandsAgain(at, before, { panel_brand: "", inverter_brand: "Havells" })).toBe("consent");
    expect(brandsAgain(at, before, { panel_brand: "Adani Solar", inverter_brand: "Havells" })).toBe("consent");
  });

  it("is left alone when the brands read are the same, or the brands are still ahead", () => {
    expect(brandsAgain(at, before, { panel_brand: "Waaree", inverter_brand: "Havells" })).toBeNull();
    expect(brandsAgain(BRANDS_AT, before, { panel_brand: "" })).toBeNull();
  });
});

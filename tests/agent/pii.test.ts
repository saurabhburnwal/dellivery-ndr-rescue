import { describe, expect, it } from "vitest";
import { maskPII, maskPIIWithMap, unmaskHouseNumbers } from "@/lib/agent/pii";

describe("pii: maskPII", () => {
  it("masks phone numbers and emails while preserving 6-digit pincodes", () => {
    const input =
      "Call me at +91 98765 43210 or 9123456789, email rahul.k@example.com, pincode 560038";
    const { masked, found } = maskPII(input);
    expect(masked).not.toContain("98765");
    expect(masked).not.toContain("9123456789");
    expect(masked).not.toContain("rahul.k@example.com");
    expect(masked).toContain("[PHONE]");
    expect(masked).toContain("[EMAIL]");
    expect(masked).toContain("560038");
    expect(found).toContain("phone");
    expect(found).toContain("email");
  });

  it("masks house/flat numbers inside address lines and restores them via unmaskHouseNumbers", () => {
    const input =
      "The address is wrong. It is Flat 1, Test Street, near SBI ATM, pincode 560038";
    const res = maskPIIWithMap(input);
    expect(res.masked).toContain("[HOUSE]");
    expect(res.masked).not.toContain("Flat 1");
    expect(res.masked).toContain("560038");
    expect(res.found).toContain("house");
    expect(unmaskHouseNumbers("[HOUSE], Test Street", res.houseOriginals)).toBe(
      "Flat 1, Test Street",
    );
  });

  it("does not mask phrases like 'House no is missing' or 5-digit invalid pincodes", () => {
    const input =
      "House no is missing. Full address: Flat 12B, MG Road, landmark City Mall, 40002";
    const { masked } = maskPII(input);
    expect(masked).toContain("House no is missing");
    expect(masked).toContain("[HOUSE]");
    expect(masked).not.toContain("Flat 12B");
    expect(masked).toContain("40002");
  });

  it("masks provided customer name", () => {
    const input = "Hi, I am Priya calling about my order to 411021";
    const { masked, found } = maskPII(input, "Priya");
    expect(masked).not.toContain("Priya");
    expect(masked).toContain("[NAME]");
    expect(masked).toContain("411021");
    expect(found).toContain("name");
  });
});

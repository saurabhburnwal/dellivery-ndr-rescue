import { describe, expect, it } from "vitest";
import {
  addDaysIst,
  formatIstDate,
  getAllowedReattemptDates,
  isSundayIst,
  mapHourToSlot,
  parseDayWord,
  parseTimeSlot,
  resolveReattemptDate,
  validateReattemptDate,
} from "@/lib/agent/policy";

describe("policy: IST dates and re-attempt window", () => {
  it("handles IST midnight rollover accurately (UTC+05:30)", () => {
    // 2026-05-04 18:29:59 UTC == 2026-05-04 23:59:59 IST
    expect(formatIstDate(new Date("2026-05-04T18:29:59Z"))).toBe("2026-05-04");
    // 2026-05-04 18:30:00 UTC == 2026-05-05 00:00:00 IST
    expect(formatIstDate(new Date("2026-05-04T18:30:00Z"))).toBe("2026-05-05");
  });

  it("allows today..today+3 IST and skips Sundays", () => {
    // 2026-05-08 is Friday IST; +0 Fri, +1 Sat, +2 Sun (SKIP), +3 Mon
    const fridayIst = new Date("2026-05-08T06:00:00Z");
    const allowed = getAllowedReattemptDates(fridayIst);
    expect(allowed).toEqual(["2026-05-08", "2026-05-09", "2026-05-11"]);
    expect(allowed.some(isSundayIst)).toBe(false);
  });

  it("rejects Sunday, past dates, and dates beyond +3 days", () => {
    // 2026-05-09 is Saturday IST
    const saturdayIst = new Date("2026-05-09T06:00:00Z");
    // Tomorrow (+1) is Sunday 2026-05-10 -> rejected
    expect(resolveReattemptDate({ dayOffset: 1 }, saturdayIst)).toMatchObject({
      valid: false,
      reason: "sunday",
      date: "2026-05-10",
    });
    // Day after tomorrow (+2) is Monday 2026-05-11 -> valid
    expect(resolveReattemptDate({ dayOffset: 2 }, saturdayIst)).toMatchObject({
      valid: true,
      date: "2026-05-11",
    });
    // +3 is Tuesday 2026-05-12 -> valid
    expect(resolveReattemptDate({ dayOffset: 3 }, saturdayIst)).toMatchObject({
      valid: true,
      date: "2026-05-12",
    });
    // +4 is Wednesday 2026-05-13 -> rejected (too_far)
    expect(resolveReattemptDate({ dayOffset: 4 }, saturdayIst)).toMatchObject({
      valid: false,
      reason: "too_far",
    });
    // Past date -> rejected
    expect(validateReattemptDate("2026-05-08", saturdayIst)).toMatchObject({
      valid: false,
      reason: "past",
    });
    // Explicit Sunday weekday -> rejected
    expect(resolveReattemptDate({ weekday: "sunday" }, saturdayIst)).toMatchObject({
      valid: false,
      reason: "sunday",
    });
  });

  it("handles month/year boundary via addDaysIst", () => {
    expect(addDaysIst("2026-12-30", 3)).toBe("2027-01-02");
  });
});

describe("policy: parseDayWord multilingual", () => {
  it("parses English, Hinglish (kal = tomorrow), Hindi, Tamil, and Kannada", () => {
    expect(parseDayWord("today please")).toEqual({ dayOffset: 0 });
    expect(parseDayWord("aaj bhej do")).toEqual({ dayOffset: 0 });
    expect(parseDayWord("kal shaam ko")).toEqual({ dayOffset: 1 });
    expect(parseDayWord("parso subah")).toEqual({ dayOffset: 2 });
    expect(parseDayWord("deliver tomorrow")).toEqual({ dayOffset: 1 });
    expect(parseDayWord("day after tomorrow")).toEqual({ dayOffset: 2 });

    // Hindi
    expect(parseDayWord("आज भेज दो")).toEqual({ dayOffset: 0 });
    expect(parseDayWord("कल शाम को")).toEqual({ dayOffset: 1 });
    expect(parseDayWord("परसों सुबह")).toEqual({ dayOffset: 2 });

    // Tamil
    expect(parseDayWord("இன்று")).toEqual({ dayOffset: 0 });
    expect(parseDayWord("நாளை மாலை")).toEqual({ dayOffset: 1 });
    expect(parseDayWord("நாளை மறுநாள் காலை")).toEqual({ dayOffset: 2 });

    // Kannada
    expect(parseDayWord("ಇಂದು")).toEqual({ dayOffset: 0 });
    expect(parseDayWord("ನಾಳೆ ಸಂಜೆ")).toEqual({ dayOffset: 1 });
    expect(parseDayWord("ನಾಡಿದ್ದು ಬೆಳಿಗ್ಗೆ")).toEqual({ dayOffset: 2 });

    // Weekdays
    expect(parseDayWord("come on Wednesday")).toEqual({ weekday: "wednesday" });
    expect(parseDayWord("somwar ko aana")).toEqual({ weekday: "monday" });
    expect(parseDayWord("रविवार को आओ")).toEqual({ weekday: "sunday" });
  });
});

describe("policy: parseTimeSlot and mapHourToSlot", () => {
  it("maps hours strictly: <12 morning, 12-16 afternoon, >16 evening", () => {
    expect(mapHourToSlot(9)).toBe("morning");
    expect(mapHourToSlot(11, 59)).toBe("morning");
    expect(mapHourToSlot(12, 0)).toBe("afternoon");
    expect(mapHourToSlot(16, 0)).toBe("afternoon");
    expect(mapHourToSlot(16, 1)).toBe("evening");
    expect(mapHourToSlot(17, 0)).toBe("evening");
  });

  it("parses clock times and multilingual slot words", () => {
    expect(parseTimeSlot("10 am")).toBe("morning");
    expect(parseTimeSlot("2:30 pm")).toBe("afternoon");
    expect(parseTimeSlot("5 pm")).toBe("evening");
    expect(parseTimeSlot("14:00")).toBe("afternoon");
    expect(parseTimeSlot("18:30")).toBe("evening");

    // Morning
    expect(parseTimeSlot("subah aana")).toBe("morning");
    expect(parseTimeSlot("सुबह")).toBe("morning");
    expect(parseTimeSlot("காலை")).toBe("morning");
    expect(parseTimeSlot("ಬೆಳಿಗ್ಗೆ")).toBe("morning");

    // Afternoon
    expect(parseTimeSlot("dopahar mein")).toBe("afternoon");
    expect(parseTimeSlot("दोपहर")).toBe("afternoon");
    expect(parseTimeSlot("மதியம்")).toBe("afternoon");
    expect(parseTimeSlot("ಮಧ್ಯಾಹ್ನ")).toBe("afternoon");

    // Evening
    expect(parseTimeSlot("shaam ko")).toBe("evening");
    expect(parseTimeSlot("sham mein")).toBe("evening");
    expect(parseTimeSlot("शाम")).toBe("evening");
    expect(parseTimeSlot("சாயங்காலம்")).toBe("evening");
    expect(parseTimeSlot("மாலை")).toBe("evening");
    expect(parseTimeSlot("ಸಂಜೆ")).toBe("evening");
  });
});

it("rejects a slot that has already ended today", async () => {
  const { slotHasPassed } = await import("@/lib/agent/policy");
  const sixPm = new Date("2026-12-28T12:30:00Z");
  expect(slotHasPassed("2026-12-28", "morning", sixPm)).toBe(true);
  expect(slotHasPassed("2026-12-28", "afternoon", sixPm)).toBe(true);
  expect(slotHasPassed("2026-12-28", "evening", sixPm)).toBe(false);
  expect(slotHasPassed("2026-12-29", "morning", sixPm)).toBe(false);
});

it.each([
  ["kal shaam 9 baje", "evening"], ["9 baje shaam ko", "evening"], ["कल शाम 9 बजे", "evening"], ["tomorrow evening at 7", "evening"],
  ["kal subah 9 baje", "morning"], ["tomorrow at 9", "morning"], ["kal 9 baje", "morning"], ["evening nahi, subah 9 baje", "morning"],
])("reads the part of the day before the clock hour — %s", async (text, slot) => {
  const { parseTimeSlot } = await import("@/lib/agent/policy");
  expect(parseTimeSlot(text)).toBe(slot);
});

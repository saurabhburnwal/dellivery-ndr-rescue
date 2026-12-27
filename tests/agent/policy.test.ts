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

describe("calendar dates", () => {
  const now = new Date("2026-12-28T05:00:00Z");
  const resolve = async (text: string) => {
    const { parseDayWord, resolveReattemptDate } = await import("@/lib/agent/policy");
    return resolveReattemptDate(parseDayWord(text), now);
  };

  it.each(["29 Dec evening", "Dec 29 evening", "Tue, 29 Dec, evening", "29th December", "29 Dec 2026", "29 Dec 7 pm", "29th evening", "29th", "Dec 29", "29/12 evening", "29-12, shaam",
    "29 tareekh shaam ko", "29 दिसंबर शाम", "२९ दिसंबर", "29 டிசம்பர் மாலை", "29 ಡಿಸೆಂಬರ್ ಸಂಜೆ", "not 30 Dec, 29 Dec"])(
    "reads the date the way our own messages write it — %s", async text => {
      expect(await resolve(text)).toMatchObject({ valid: true, date: "2026-12-29" });
    });

  it.each([["5 Jan", "2027-01-05", "too_far"], ["21 Dec", "2026-12-21", "past"], ["29 Dec 2027", "2027-12-29", "too_far"]])(
    "does not move a date outside the booking window — %s", async (text, date, reason) => {
      expect(await resolve(text)).toMatchObject({ valid: false, date, reason });
    });

  it.each(["12 26 January Marg", "15 August Road", "7th Main Road", "Flat 29 MG Road", "I may 5 minutes late", "560029",
    "29", "flat 29", "29 MG Road", "29/12 MG Road", "29/12", "after 2", "30/31 evening"])(
    "does not read an address or a number as a date — %s", async text => expect(await resolve(text)).toBeNull());

  it("reports a Sunday instead of booking it", async () => {
    const { parseDayWord, resolveReattemptDate } = await import("@/lib/agent/policy");
    expect(resolveReattemptDate(parseDayWord("3 Jan morning"), new Date("2026-12-31T05:00:00Z")))
      .toMatchObject({ valid: false, date: "2027-01-03", reason: "sunday" });
  });

  it("accepts a yes that repeats the date and refuses a yes for another date", async () => {
    const { checkExplicitConsent } = await import("@/lib/agent/consent");
    const pending = { type: "reattempt", date: "2026-12-29", slot: "evening" } as const;
    expect(checkExplicitConsent("Yes, Tue, 29 Dec, evening", pending, now).allowed).toBe(true);
    expect(checkExplicitConsent("yes 30 Dec", pending, now).allowed).toBe(false);
    expect(checkExplicitConsent("yes 29 Jan", pending, now).allowed).toBe(false);
  });
});

import { expect, it } from "vitest";
import { themeScript } from "@/components/ThemeToggle";

// Runs the head script against a pretend device and returns the page's theme.
function start(saved: string | null, darkDevice: boolean, storage = () => saved) {
  const root: { theme?: string } = {};
  const device = { matches: darkDevice, change: () => {}, addEventListener(_: string, run: () => void) { this.change = run; } };
  new Function("matchMedia", "localStorage", "document", themeScript)(
    () => device, { getItem: storage }, { documentElement: { dataset: root } },
  );
  return { root, device };
}

it("follows the device, also when the device changes later", () => {
  const { root, device } = start(null, false);
  expect(root.theme).toBe("light");
  device.matches = true;
  device.change();
  expect(root.theme).toBe("dark");
});

it("keeps the theme the person chose", () => {
  const { root, device } = start("dark", false);
  expect(root.theme).toBe("dark");
  device.change();
  expect(root.theme).toBe("dark");
});

it("still picks a theme when storage is blocked", () => {
  expect(start(null, true, () => { throw new Error("blocked"); }).root.theme).toBe("dark");
});

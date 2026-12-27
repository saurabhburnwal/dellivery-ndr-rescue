import { expect, it } from "vitest";
import { encodeWav } from "@/components/call/wav";
import { sttSeconds } from "@/lib/voice/budget";

it("encodes little-endian mono PCM, clipping out-of-range samples", async () => {
  const blob = encodeWav(new Float32Array([-2, -0.5, 0, 0.5, 2]));
  const bytes = new DataView(await blob.arrayBuffer());
  expect(blob.type).toBe("audio/wav");
  expect(bytes.getUint16(22, true)).toBe(1);
  expect(bytes.getUint32(24, true)).toBe(16000);
  expect(bytes.getUint16(34, true)).toBe(16);
  expect([44, 46, 48, 50, 52].map(offset => bytes.getInt16(offset, true))).toEqual([-32768, -16384, 0, 16384, 32767]);
});

it("produces a WAV the voice route can measure", async () => {
  expect(await sttSeconds(encodeWav(new Float32Array(16000 * 15)))).toBe(15);
});

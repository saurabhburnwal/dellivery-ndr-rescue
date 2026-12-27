// Run with node tests/ui-chat/generate-icons.mjs from the project root.
// Next.js already includes sharp.
import sharp from "sharp";

for (const size of [192, 512]) {
  await sharp("public/icons/parcel.svg").resize(size).png().toFile(`public/icons/parcel-${size}.png`);
}

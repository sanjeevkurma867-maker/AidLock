/** Shrinks a photo until it fits in a message. Returns the JPEG as base64. */
export async function shrink(file: Blob): Promise<string> {
  const picture = await createImageBitmap(file).catch(() => null);
  if (!picture) throw new Error("That picture could not be read. Try another one.");
  const canvas = document.createElement("canvas");
  for (let side = 760; side > 160; side *= 0.75) {
    const scale = Math.min(1, side / Math.max(picture.width, picture.height));
    canvas.width = Math.round(picture.width * scale);
    canvas.height = Math.round(picture.height * scale);
    canvas.getContext("2d")!.drawImage(picture, 0, 0, canvas.width, canvas.height);
    for (const quality of [0.75, 0.6, 0.45]) {
      const jpeg = canvas.toDataURL("image/jpeg", quality).split(",")[1];
      if (jpeg && jpeg.length < 45_000) return jpeg;
    }
  }
  throw new Error("That picture is too large. Try another one.");
}

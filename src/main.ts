import { generateHeightmap } from "./noise.ts";

const WIDTH = 512;
const HEIGHT = 512;

window.addEventListener("load", () => {
  const canvas = document.getElementById("terrain") as HTMLCanvasElement | null;
  if (!canvas) {
    console.error("Canvas element #terrain not found");
    return;
  }

  const ctx = canvas.getContext("2d");
  if (!ctx) {
    console.error("Could not get 2D rendering context");
    return;
  }

  // Generate the heightmap (values in [0, 1])
  const heightmap = generateHeightmap(WIDTH, HEIGHT);

  // Render as grayscale via ImageData
  const imageData = ctx.createImageData(WIDTH, HEIGHT);
  const pixels = imageData.data; // Uint8ClampedArray, RGBA

  for (let i = 0; i < WIDTH * HEIGHT; i++) {
    const gray = Math.round(heightmap[i] * 255);
    const base = i * 4;
    pixels[base + 0] = gray; // R
    pixels[base + 1] = gray; // G
    pixels[base + 2] = gray; // B
    pixels[base + 3] = 255;  // A (fully opaque)
  }

  ctx.putImageData(imageData, 0, 0);
});

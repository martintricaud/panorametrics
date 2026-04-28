/**
 * WebGPU device initialisation.
 * Shows a DOM error message and throws if WebGPU is unavailable.
 */
export async function initWebGPU(): Promise<{ device: GPUDevice }> {
  if (!navigator.gpu) {
    showError("WebGPU is not supported in this browser.");
    throw new Error("WebGPU not supported");
  }

  const adapter = await navigator.gpu.requestAdapter();
  if (!adapter) {
    showError("No WebGPU adapter found (GPU may be unavailable or blocked).");
    throw new Error("No WebGPU adapter");
  }

  const device = await adapter.requestDevice();

  device.lost.then((info) => {
    console.error("WebGPU device lost:", info.message);
  });

  return { device };
}

function showError(message: string): void {
  const el = document.createElement("p");
  el.style.cssText =
    "color:red;font-weight:bold;padding:1rem;font-family:sans-serif";
  el.textContent = message;
  document.body.prepend(el);
}

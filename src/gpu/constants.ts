/**
 * WebGPU usage flag constants.
 *
 * TypeScript's built-in DOM lib exposes the flag types (GPUTextureUsageFlags,
 * GPUBufferUsageFlags, GPUMapModeFlags) as plain `number` aliases but does not
 * declare the corresponding runtime constant objects (GPUTextureUsage, etc.).
 * We define them here from the WebGPU specification values so that strict-mode
 * TypeScript compiles without requiring an additional @webgpu/types package.
 *
 * Spec: https://www.w3.org/TR/webgpu/#namespacedef-gputextureusage
 */

export const GPUTextureUsage = {
  COPY_SRC:         0x01 as GPUTextureUsageFlags,
  COPY_DST:         0x02 as GPUTextureUsageFlags,
  TEXTURE_BINDING:  0x04 as GPUTextureUsageFlags,
  STORAGE_BINDING:  0x08 as GPUTextureUsageFlags,
  RENDER_ATTACHMENT:0x10 as GPUTextureUsageFlags,
} as const;

export const GPUBufferUsage = {
  MAP_READ:   0x0001 as GPUBufferUsageFlags,
  MAP_WRITE:  0x0002 as GPUBufferUsageFlags,
  COPY_SRC:   0x0004 as GPUBufferUsageFlags,
  COPY_DST:   0x0008 as GPUBufferUsageFlags,
  INDEX:      0x0010 as GPUBufferUsageFlags,
  VERTEX:     0x0020 as GPUBufferUsageFlags,
  UNIFORM:    0x0040 as GPUBufferUsageFlags,
  STORAGE:    0x0080 as GPUBufferUsageFlags,
  INDIRECT:   0x0100 as GPUBufferUsageFlags,
  QUERY_RESOLVE: 0x0200 as GPUBufferUsageFlags,
} as const;

export const GPUMapMode = {
  READ:  0x0001 as GPUMapModeFlags,
  WRITE: 0x0002 as GPUMapModeFlags,
} as const;

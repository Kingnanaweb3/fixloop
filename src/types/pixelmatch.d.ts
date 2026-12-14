declare module 'pixelmatch' {
  /** Returns the number of pixels that differ between the two images. */
  export default function pixelmatch(
    img1: Uint8Array | Uint8ClampedArray,
    img2: Uint8Array | Uint8ClampedArray,
    output: Uint8Array | Uint8ClampedArray | null,
    width: number,
    height: number,
    options?: { threshold?: number; includeAA?: boolean; alpha?: number },
  ): number;
}

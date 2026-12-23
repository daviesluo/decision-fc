const INK = '#0b1a12';

/**
 * Dark ink or white, whichever reads better on a club's colour.
 *
 * Measured as contrast rather than brightness: by brightness, white numbers sat
 * on orange at 2.6 to 1.
 */
export function contrastText(hex: string): string {
  const light = luminance(hex);
  const onInk = (light + 0.05) / (luminance(INK) + 0.05);
  const onWhite = 1.05 / (light + 0.05);
  return onInk > onWhite ? INK : '#ffffff';
}

/** Relative luminance, as the contrast guidelines define it. */
function luminance(hex: string): number {
  const channel = (at: number) => {
    const c = parseInt(hex.slice(at, at + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
}

/**
 * Screen-share protection (spec 06 Req 10, D9; spike 1.2). The live window turns on the OS
 * capture exclusion (`setContentProtection`) once it opens after consent. Before Start, a
 * self-check captures the window's area of the screen through the same OS capture API a meeting
 * app uses, once with protection off and once with it on: if the two look the same, the window
 * isn't hidden on this computer and the interviewer must acknowledge a warning before Start.
 * Window thumbnails can't be used: Windows renders them even for protected windows (measured
 * 17 Nov 2026). It can't detect a phone camera or a capture tool that bypasses the exclusion;
 * the screen says so.
 */

/** Mean absolute difference per colour channel (0–255) between two equal-size BGRA bitmaps. */
export function meanDiff(a: Uint8Array, b: Uint8Array): number {
  if (!a.length || a.length !== b.length) return 0;
  let sum = 0;
  let n = 0;
  for (let i = 0; i < a.length; i += 4) {
    sum +=
      Math.abs(a[i]! - b[i]!) + Math.abs(a[i + 1]! - b[i + 1]!) + Math.abs(a[i + 2]! - b[i + 2]!);
    n += 3;
  }
  return sum / n;
}

export type ProtectionDeps = {
  setProtection(on: boolean): void;
  /** The window's area of the screen, through the OS screen capture; null if unavailable. */
  captureRegion(): Promise<Uint8Array | null>;
  wait(ms: number): Promise<void>;
};

export async function protectionSelfCheck(deps: ProtectionDeps): Promise<{ protected: boolean }> {
  try {
    deps.setProtection(false);
    await deps.wait(250);
    const plain = await deps.captureRegion();
    deps.setProtection(true);
    await deps.wait(350);
    const hidden = await deps.captureRegion();
    // Unknown counts as unprotected: the interviewer is warned rather than falsely reassured.
    if (!plain || !hidden) return { protected: false };
    return { protected: meanDiff(plain, hidden) > 12 };
  } finally {
    // Off again until the live window opens (Req 10.2: on only after consent).
    deps.setProtection(false);
  }
}

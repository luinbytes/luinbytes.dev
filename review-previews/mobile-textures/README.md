# Mobile Pixel view textures

Captures from the local production export (`npm run preview`, port 3004) in Chromium via Playwright, dark scheme, reduced motion, seed `mobile-textures`. Each capture waits for `data-renderer="three"`, at least 5 rendered frames, then pauses the renderer through `visibilitychange` before the screenshot.

"Before" uses the same build with the three `*-mobile.webp` requests for the atlas, foreground and water layer fulfilled from the full files. That matches what the base commit loaded on mobile (it already used `pixel-pond-world-mobile.webp`).

| Texture | Full | Mobile | Encoding |
| --- | ---: | ---: | --- |
| `pixel-koi-atlas` | 1,063,708 B | 478,080 B | lossy q82 |
| `pixel-pond-foreground` | 1,613,324 B | 244,434 B | lossy q75 |
| `pixel-pond-water-layer` | 1,039,792 B | 196,138 B | lossy q75 |
| **Total** | **3,716,824 B** | **918,652 B** | -75% |

The mobile files keep the original dimensions. Alpha is lossless and identical to the originals at every pixel, so the feeding hit map (`alpha > 96`) is unchanged: 0 mismatches.

## Pixel diff (390 × 844 at DPR 3, 2,962,440 pixels, max channel difference)

| Comparison | > 3 | > 16 | > 48 | Mean |
| --- | ---: | ---: | ---: | ---: |
| After vs a second after run (noise floor) | 1,260 | 477 | 72 | 0.008 |
| Before vs after | 324,857 | 15,980 | 378 | 1.084 |

Most of the change is low-level lossy noise. The largest local differences are on the opaque foreground bank: lossy WebP stores colour at half resolution, which softens colour edges between neighbouring leaf blocks a little. Block shapes and koi sprites stay intact.

- [Mobile before](./mobile390x844-dark-pixel-before.jpg) · [Mobile after](./mobile390x844-dark-pixel-after.jpg)
- [Diff ×4](./mobile390x844-diff-x4.png): UI overlays are identical, so they show as black.
- [Largest-difference crop, before left / after right](./mobile390x844-crop-water-before-left-after-right.png)
- [Koi crop, before left / after right](./mobile390x844-crop-koi-before-left-after-right.png)
- [Desktop after](./desktop1440x900-dark-pixel-after.jpg): this capture requested only the full textures.

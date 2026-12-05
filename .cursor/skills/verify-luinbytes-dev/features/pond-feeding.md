# Feed the fish

Activating **Feed the fish** or clicking open water drops food in the background pond. A koi reserves a pellet, swims to it, and eats.

## Sub-features

- `feed-drop` a click on feedable water drops exactly one pellet group where clicked. The button drops food at an unobstructed water point near the viewport centre.
- `feed-reserve` a fish reserves the food (`data-food-reservations` non-empty).
- `feed-eat` a fish completes the cycle (`data-fish-fed-count` > 0), never leaves the water, and food on screen never exceeds 8.

## How to get to it (user POV)

- Open `/` and use **Feed the fish** or click open water.
- Tab to **Feed the fish** and press Enter or Space in either ASCII or Pixel view. The button is hidden when the pond falls back to static art.
- Touch/tap works the same on mobile (not driven by this skill yet).

## Driving it with drive.sh (Playwright)

Preconditions: doctor passes; page loaded at `/?pond-seed=verify-skill` and `[data-pond-state]` has `data-fish-positions`.

- **Find water.** `bin/drive.sh pond-feeding`. The harness hovers a 55 px grid until `[data-pond-state]` reports `data-food-affordance="true"`. Screenshot `01-before-click-pond.png`.
- **Click.** Real `mouse.click` at that point. `data-food-dropped-count` goes from N to N+1 and `data-food-count` > 0; `data-food-last-drop` equals `data-food-requested-at`. Screenshot `02-food-dropped.png`.
- **Reserve and eat.** `data-food-reservations` becomes non-empty (≤20 s), then `data-fish-fed-count` > 0 (≤40 s). Screenshots `03-fish-reserved-food.png`, `04-fish-fed.png`; final counters in `pond-state.json`.
- **Invariants.** `data-fish-water-violation="false"`, `data-food-max-count` ≤ 8.

The production browser tests in `tests/browser/feed_button_test.py` use Tab, Enter and Space in both views. They check the focus outline, food drop and splash counters, and that the button is hidden when the renderer falls back.

## Gotchas

- The hero card and nav obscure the pond (`data-pond-obscures`); clicks there do nothing. That is why the harness searches for an affordance instead of using fixed coordinates.
- The `data-*` counters exist only when `window.__POND_TEST_DIAGNOSTICS__` is true. Without it the pond still works but is unobservable through attributes.
- Eating can take 10-30 s; do not shorten the 40 s wait. Do not weaken the journey if a fish never eats: report a failure with `pond-state.json`.
- A right-click must not drop food (covered by the repo's own e2e `test_food_drop_reservation_and_feeding`, not by this journey).

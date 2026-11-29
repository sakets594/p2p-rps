# House rules for game views

**Fairness and truth**
- Seats own colours: seat A coral, seat B sky, on both screens. The app reserves `data-seat` (it swaps `--me`/`--them` for
  everything inside), so mark your own elements with another attribute unless you want that.
- A shape or mark backs up every colour difference.
- A timed game starts its clock after the opening card. Results wait for the animation that shows them.
- The room shows VICTORY/DEFEAT the moment a match finishes. A game that stages its own ending sets
  `ownsResultSound: true` in `js/games.js` and calls `resultSound()` (or plays `game.won`/`lost`/`draw`) itself.
- State never depends on an animation finishing: hidden tabs pause animation. Use a timer for anything that must happen.
- Every timer and listener checks that the game still exists; `destroy()` stops loops, tweens and sounds.

**Waits and switches** (the app shell too, not only game views)
- Nothing appears, disappears, jumps or changes size without a transition, and nothing waits without an indicator.
  Every rule below is a case of this one. A `hidden` toggle needs a fade, either a CSS `animation` on the shown state
  or `enter()`. The quick way to check is a contact sheet of a recorded match: something present in one frame and gone
  in the next, with nothing in between, breaks this rule.
- The layout holds still. Nothing moves because something else changed: whatever changes during play gets its full
  space from the start, so the things around it never shift. That covers status lines, scores, timers, a growing row
  of pieces, and buttons that swap.
  - Status lines get a fixed box of two lines in `rem` plus `fitLines()`, which shrinks a long message to fit.
  - Numbers get tabular figures and room for their widest value.
  - Buttons that swap share one grid cell, as Quick Draw's FIRE! and Step up do.
  - A row of pieces fills fixed slots, as Emoji Charades' stage does.
  - Hide with `opacity` or `visibility`, so the element keeps its space.
  - Gliding the neighbours to their new place is still movement, so it is no fix.
  - A real change of scene, such as Battleship's radar arriving for the battle, happens once per match, with the boards
    faded out.
  - `scripts/shift-check.mjs` lists every element that moved (game-check skill, layout.md).
- Every wait that can pass 150 ms shows a spinner (`.spin`) with words naming what it waits for: "Connecting…",
  "Waiting for Sam to accept…". Shorter waits show nothing, so nothing flashes.
- Start loading before the tap: on hover, focus or touchstart, or the moment it becomes likely, as `prefetchGame()` does
  for a proposed game.
- A button that starts something turns busy on the tap ("Starting…") and is disabled, so a second tap does nothing.
- Screens and room phases cross-fade through `swap()` in `js/main.js`; inside a game, the next phase arrives with
  `arrive()` or `enter()`. Content that comes later gets its space up front (the QR box, the loading card at the stage's
  height), so the page holds still.
- The stage stays full from the first frame. A game builds out of sight and shows whole (`mountGame` in `js/main.js`
  shows the game's poster until then). Its board keeps its playing size through every phase, and a wait for the
  friend plays on top of the board instead of replacing it, as Draw & Guess's "picking a word" does.
- A failure says what happened and what the player can do next.
- Check on a throttled connection with an empty cache, since that is what a first visit to the live site is.

**Firefox speed** (the user plays on Firefox with a retina screen)
- `bake()` any conic, repeating or layered gradient that sits under moving things.
- Animate `transform` and `opacity` only; fade a scrim's opacity, never a background colour.
- Large box-shadows (inset above all) and rounded `overflow: hidden` around a moving layer halve the frame rate: use borders
  and square clips.
- Blur, `mix-blend-mode`, SVG turbulence and SVG pattern fills belong in a bitmap painted once.
- Measure at retina size too: `zoom: 2` on the page in a 2880x1800 window. Put `watchPace()` on a game with one costly extra.

**GSAP**
- GSAP freezes CSS `scale`/`rotate`/`translate` on any element it moves: give the moving element a child for CSS motion.
- Bring elements in with `arrive()` or `enter()`: a bare `gsap.from` on anything with a CSS `transition` (every button) sticks at its
  start position.
- Use `fromTo` with `clearProps` when a second tween could start before the first ends.
- Wrap `SplitText` targets in a plain block, since grid and flex parents turn each word into an item.

**Layout**
- Stage plus controls fit the window: cap the stage with `100dvh`, and check 390x844 and 1280x720.
- Text fits at phone width; `titleCard` shrinks long titles itself, `fitText()` shrinks player names. Try a long name.
- Check in the real room, whose header takes 110 px, in every phase (setup, play, end), not only on the preview page.
- Honour reduced motion with `calm()`.
- Art, sound and fonts need a licence that allows redistribution; record it in `vendor/README.md`.
- A skin's baked background may not rely on `url()` images inside gradients; `bake()` leaves those to the browser.

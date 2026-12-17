# UI review: v1 → v2

A critique of the first Memory Jar interface, the Dribbble patterns used to fix it, and which React Bits components carry each change.

## What was wrong with v1

| # | Problem | Why it matters |
|---|---|---|
| 1 | **A generic template feel.** A glass top bar, a glass dock and a centered object made up the "starter glassmorphism" layout. The system font gave it no personality. | A journaling product is emotional. The UI read like a settings app. |
| 2 | **No headline or story.** The only words on screen were "46 memories in 2026" in a 13px chip. | The year is the point of the product, and the screen didn't say so. |
| 3 | **Weak hierarchy in the dock.** "Shake" (a toy) had a prime slot, while the labels were 11px grey and nothing showed state (no active item, no reminder). | The primary jobs (add, relive, sync, back up) weren't ranked. |
| 4 | **The jar was framed dead centre on desktop.** It left wide empty sides and nowhere for text. | Dribbble-style 3D heroes balance the object against type. |
| 5 | **The editor felt like a form.** Uppercase field labels, a grey textarea and tiny mood pills. | Writing a memory should feel like writing on paper. |
| 6 | **The list was a flat table.** Month headings plus identical rows, with stats as four plain boxes. | There was no "year in review" payoff and photos were 52px thumbnails. |
| 7 | **No way to relive memories.** You could only read orbs one at a time, or scroll a list. | Reliving the year is the reward that keeps people adding. |
| 8 | **The pairing steps were unlabeled bars.** Users couldn't tell where they were in a two-device flow. | Two-device flows are confusing, so the steps need names. |
| 9 | **Feedback was flat.** Plain text toasts, plain checkboxes, nothing when a memory dropped in. | It lacked tactile delight on the moments that matter. |
| 10 | **Mobile had no hover preview** and the safe-area spacing was thin. | Over half of use will be phones. |

## Dribbble patterns borrowed

These are recurring patterns from Dribbble shots of 3D landing heroes, journaling apps and "year in review" screens. They are not copied from any single shot.

- **Serif plus sans pairing.** An expressive italic serif for headlines (Instrument Serif) over a clean geometric sans (Plus Jakarta Sans).
- **An off-centre 3D hero.** The object sits right, the headline and key stats sit left, and a single strong CTA leads.
- **A bento grid for stats.** Mixed-size tiles with one hero number, a heat strip and a photo mosaic.
- **A floating dock with magnification**, an active dot and reminder badges.
- **Swipeable card stacks** for browsing personal content.
- **A segmented pill** for switching years, instead of loose buttons.
- **Paper-feel composing.** A large serif input, big tactile mood "orbs", and a dashed photo drop zone.
- **Spotlight hover glow** on cards, and subtle shine on status text.

## Change map

| Problem | v2 change | React Bits component |
|---|---|---|
| 1, 2 | Serif headline "Your 2026, *kept*." that animates in, plus a private status line | `BlurText`, `ShinyText` |
| 2 | Animated stat row (memories / months / photos) | `CountUp` |
| 3 | Magnifying dock: Jar, Year, **Add**, Relive, Sync, Backup, with an active dot and a backup badge | `Dock` |
| 3, 9 | A spark burst on Add and on "Drop into the jar" | `ClickSpark` |
| 4 | Camera view offset puts the jar right of the text on wide screens and centred on phones | (scene) |
| 5 | Paper-style composer with large orb mood picker and photo drop zone | (custom) |
| 6 | "Year in review" bento grid plus a timeline of cards | `SpotlightCard`, `CountUp` |
| 7 | **Relive**: a swipeable stack of memory cards | `Stack` |
| 8 | Labeled 4-step pairing: Invite → Reply → Verify → Sync | `Stepper` |
| 9 | Swipe-to-dismiss toasts, squishy switches | `SwipeToast`, `SquishSwitch` |
| Year switch | Rubber-band segmented year picker | `RubberSegment` |
| 10 | The tap target is the orb itself (it opens a card), with larger safe-area padding | (custom) |

All React Bits components are copied unmodified into `src/components/reactbits/` (JS + CSS variants), under their own license.

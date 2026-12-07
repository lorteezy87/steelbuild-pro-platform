# SteelBuild Pro landing (Ferro)

A one-page landing site for SteelBuild Pro in the Ferro look: near-black ground, faint glass panels with a lit rim,
brushed metal, film grain, a breathing light beam, and SteelBuild gold as the single accent. Under the hero an example
erection job comes alive once as it scrolls in: the look-ahead gauge fills, deliveries count up, the sidebar pill moves
to Drawings, the assistant flags a held sequence, the clock rolls and field view switches on, the pay application
line draws in and the crew-hours bars fill.

Built from the uberdesigner templates haelith, ai-glow-button and stack-glass (the "haelith landing (Ferro)" build),
with SteelBuild Pro's copy, plans and an invented example job.

It is a separate Vite + React app. It does not replace the platform's server-rendered front page
(`server/platform/landing.ts`), which has no script and sends a policy that blocks scripts. Serving this page there
means changing that policy for the page.

## Run it

```bash
npm install
npm run dev      # shows it
npm run build    # tsc --noEmit, then vite build into dist/
```

Node 20.19+ or 22.12+. Inter is bundled from `@fontsource/inter`; the page loads nothing from other origins. Links go
to the platform's own pages (`/signup`, `/signin`, `/legal/*` and the feature pages), so they work once the build is
served from the platform's address.

## Where things are

- Page copy, plans and prices: `src/site/content.ts`. It follows `server/platform/landing.ts` (`LIST_PRICES`) and
  `shared/plans.ts`; change them together. There are no customer names, quotes or usage figures: add them only when
  they are real and you have permission to use them.
- The example job on the dashboard: `src/dashboard/content.ts` (invented, like the front page's example job).
- Colours, materials and sizes: `src/styles/tokens.css`. The gold is `--champagne` / `--mint`; the glow button's light
  tint is `TINT` in `src/site/glow/light.ts`.
- Motion: `src/lib/timeline.ts` (every motion number) and `src/lib/clock.ts` (the one animation-frame loop).

The product, the people, the companies and the numbers on the dashboard are invented.

## Licences

The icons are Lucide (https://lucide.dev, ISC), from an earlier Lucide release, drawn at stroke width 1.7. Some of them
come from Feather by Cole Bemis (MIT).

> ISC License
>
> Copyright (c) for portions of Lucide are held by Cole Bemis 2013-2022 as part of Feather (MIT). All other
> copyright (c) for Lucide are held by Lucide Contributors 2022.
>
> Permission to use, copy, modify, and/or distribute this software for any purpose with or without fee is hereby
> granted, provided that the above copyright notice and this permission notice appear in all copies.
>
> THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES WITH REGARD TO THIS SOFTWARE INCLUDING
> ALL IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR ANY SPECIAL,
> DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS,
> WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE
> USE OR PERFORMANCE OF THIS SOFTWARE.

Inter is by Rasmus Andersson and The Inter Project Authors (SIL Open Font License), via `@fontsource/inter`.

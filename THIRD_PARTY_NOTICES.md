# Third-party notices

Kiviro is MIT-licensed ([LICENSE](LICENSE)). It depends on open-source packages under their own licences; `pnpm licenses list --prod` lists them all. The licence policy is [ADR-014](docs/architecture/decisions.md), and the packages below need attribution or are named exceptions to it ([ADR-017](docs/architecture/decisions.md), [ADR-021](docs/architecture/decisions.md)).

## caniuse-lite

- Browser-support data from the [Can I use](https://caniuse.com) project by Alexis Deveria, packaged as [caniuse-lite](https://github.com/browserslist/caniuse-lite).
- Licence: [Creative Commons Attribution 4.0 International (CC BY 4.0)](https://creativecommons.org/licenses/by/4.0/).
- Used at build time by Next.js (via browserslist). Not modified.

## Geist

- Typeface by Vercel, [geist](https://github.com/vercel/geist-font).
- Licence: [SIL Open Font License 1.1](https://openfontlicense.org/). Fonts only.

## GSAP

- Animation library by GreenSock (Webflow), [gsap](https://gsap.com), used on the public website only.
- Licence: [GSAP Standard No-Charge License](https://gsap.com/standard-license). Not an OSI licence; accepted as an exception in ADR-017.

## Electron and Chromium (desktop app)

- [Electron](https://www.electronjs.org) by the OpenJS Foundation and Electron contributors, used by `apps/desktop`.
- Licence: [MIT](https://github.com/electron/electron/blob/main/LICENSE). Electron bundles Chromium and other components under their own licences; their full texts ship with every Electron build as `LICENSES.chromium.html`, which the Windows installer (spec 06 task 26) includes next to the app.
- The desktop app also bundles the Geist font (above) and React (MIT).

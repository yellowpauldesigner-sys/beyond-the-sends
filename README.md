# KEMET — Beyond the sands of time

A scroll-driven WebGL concept for curated private journeys through ancient Egypt. A pyramid comes apart stone by stone, the stones hang in the air, and the same stones rebuild as a temple. The scroll then passes through the hall, out into a sandstorm, and back to the pyramid, so the page loops.

- React + TypeScript for the interface, Three.js (WebGL 2) for the scene, GSAP for the scroll timeline
- ~3,400 instanced stone blocks; their whole transformation runs in the vertex shader
- Procedural textures, sky, dunes and dust; no image downloads

## Deploy

`public/` holds the built site and is committed, so Vercel serves it as is (see `vercel.json`).

## Rebuild

```
npm install
npm run bundle
```

This writes `public/index.html` and copies `fonts/` and `assets/` into `public/`. Commit `public/` afterwards.

## Fonts

`fonts/` contains SF Pro Display (Apple) and PP Editorial New (Pangram Pangram). Check both licenses before a public release.

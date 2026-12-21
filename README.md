# Rivals Arena

A browser-based, one-on-one arena shooter with a CPU opponent, built with Three.js.
The level geometry and its movement / shot collision mesh are loaded from `data/arena.stl`.
Z-up STL maps are rotated into the game's Y-up coordinate system; the player and CPU
follow the loaded ground surface. Both fighters have 150 health.

## Play locally

Serve this directory over HTTP (ES modules and the STL asset do not work reliably from `file://`):

```sh
python3 -m http.server 8000
```

Open `http://localhost:8000`, then choose **Enter the Arena**. Use WASD to move
(combine directions with Space to jump or C to slide), the mouse to aim, and click
to fire. Enter `test` in the browser developer console to inspect the player's
current coordinates. The first player to five eliminations wins.

## GitHub Pages

The workflow in `.github/workflows/pages.yml` deploys the repository root on every
push to `main`. In the repository settings, set **Pages → Build and deployment →
Source** to **GitHub Actions**. The page uses Three.js from jsDelivr and the
Barlow Condensed / DM Mono fonts from Google Fonts.
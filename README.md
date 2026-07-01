# Haywards Heath - City Thameslink live departures applet

A small GitHub Pages-ready web app for live departures in both directions:

- Haywards Heath (`HHE`) to City Thameslink (`CTK`)
- City Thameslink (`CTK`) to Haywards Heath (`HHE`)

The app is deliberately static: there is no build step, no framework, and no embedded API secret.

## How it works

GitHub Pages can only host static files. Live rail data therefore has to come from a browser-accessible API endpoint. This app is written for a Huxley-compatible JSON endpoint, which proxies National Rail Darwin/Live Departure Board data and supports browser CORS.

The app requests the full departure board for each origin station with service details expanded, then filters in the browser for trains whose subsequent calling points include the target station. That matters on this route because many relevant trains continue beyond City Thameslink or Haywards Heath, so the target station may not be the final destination shown on a train board.

## Quick local test

From this folder, run any static web server, for example:

```bash
python3 -m http.server 8080
```

Then open:

```text
http://localhost:8080
```

Open **Settings** in the app and set your endpoint/token.

## Deploy to GitHub Pages

1. Create a new GitHub repository.
2. Upload all files in this folder to the repository root.
3. In GitHub, go to **Settings -> Pages**.
4. Under **Build and deployment**, choose **Deploy from a branch**.
5. Choose the `main` branch and `/ (root)`, then save.
6. Open the Pages URL that GitHub gives you.

## Live data options

### Option A - personal/testing

Use a public Huxley-compatible endpoint and enter your National Rail/Darwin token in the app's **Settings** panel. The token is saved only in your own browser's `localStorage`, not committed to GitHub.

This is convenient, but it is not a production-grade secret-management approach: a token used by browser JavaScript is visible to that browser and to the endpoint receiving it.

### Option B - better public deployment

Host your own Huxley instance and configure the National Rail/Darwin token server-side on that instance. Then set the app's API base URL to your Huxley URL and leave the access-token box blank.

This keeps your National Rail token out of the static GitHub Pages site.

## Configuration

Defaults live in `config.js`:

```js
window.DEPARTURES_CONFIG = {
  apiBase: "https://huxley2.azurewebsites.net",
  accessToken: "",
  refreshSeconds: 60,
  timeWindowMinutes: 120,
  stationBoardRows: 50,
  enrichServices: true
};
```

Do not put a real private token in `config.js` before pushing to GitHub.

Settings changed in the app override these defaults in the current browser.

## Notes and limitations

- The Huxley community demo server is useful for development, but it is not guaranteed to be available.
- National Rail tokens and terms are your responsibility.
- The app scans up to `stationBoardRows` departures from each origin and filters them by calling points. Increase that value if the board looks too sparse, but avoid setting it unnecessarily high.
- GitHub Pages itself cannot run a private API proxy or hide secrets.

## Files

- `index.html` - app shell
- `styles.css` - responsive styling
- `config.js` - public defaults
- `app.js` - live data fetching, filtering, rendering, and settings
- `service-worker.js` - static app-shell cache only; API requests are not cached
- `manifest.webmanifest` and `assets/icon.svg` - installable PWA metadata

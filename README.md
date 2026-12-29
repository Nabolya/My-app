# SkyLife: Cabin Crew Companion

An installable web app (PWA) for cabin crew.

## Features
- Flight log with statistics
- Roster import from an image, read by AI
- AI flight briefings and layover plans
- City photo albums
- Language phrase helper

## Run locally
```bash
python3 -m http.server 8000
```
Open http://localhost:8000.

## AI features
They call the Anthropic API and need your own key, which the app asks for on first use and keeps in your browser. This suits personal use and demos. A public product should call the API from a backend.

## Tech
HTML, CSS, JavaScript, service worker, localStorage.

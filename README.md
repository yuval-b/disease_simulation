# micro:bit Outbreak

A classroom epidemic simulation. Students carry BBC micro:bits. The micro:bits record who is near whom using radio signal strength, and a web app runs an **SEIR or SEIRS** model on that real contact network. You can watch cases live, change the disease or step in with vaccinations and masks part-way through, then replay the recorded network with different disease settings, many times over, to see how the outbreak would have changed.

**Teachers: start with [docs/TEACHER_GUIDE.md](docs/TEACHER_GUIDE.md).**

```
[student micro:bits] --radio--> [gateway micro:bit] --USB (Web Serial)--> [web app in Chrome/Edge]
        ^                                                                         |
        +-------------- state broadcast (who is S/E/I/R + display mode) <---------+
```

## What's here

| Path | What it is |
|---|---|
| `index.html`, `css/`, `js/` | The web app (plain HTML/JavaScript, no build step) |
| `js/model.js` | SEIR/SEIRS engine. Pure functions with a seeded random number generator; the live game and the replays share it. |
| `js/replay.js` | Many-run summaries (median, 10–90 % band, final size, peak) |
| `js/live.js` | Live game loop: each 5 s window → one model step → state sent to the micro:bits |
| `js/serial.js` | Web Serial connection and parsing of gateway lines |
| `js/session.js` | Device numbering, contact recording, saving and loading sessions |
| `js/demo.js` | Simulated students that pretend to be a gateway, for rehearsing and testing |
| `js/charts.js`, `js/network.js` | Chart.js curves, D3 contact network and transmission tree |
| `js/leds.js` | The micro:bit screen pictures, used as a legend |
| `sessions/` | Simulations shared by link, see [sessions/README.md](sessions/README.md) |
| `vendor/` | Chart.js 4.4.6 and D3 7.9.0, kept in the repo so school networks can't block a CDN |
| `microbit/player/main.ts` | MakeCode program for every student micro:bit |
| `microbit/gateway/main.ts` | MakeCode program for the one gateway micro:bit |
| `tests/` | Engine tests (open `tests/index.html` from a local server) |

## Host it on GitHub Pages

1. Create a new **public** repository on GitHub (e.g. `microbit-outbreak`).
2. Upload everything in this folder (drag and drop on github.com, or `git push`).
3. In the repository, go to **Settings → Pages**. Under "Build and deployment" choose **Deploy from a branch**, branch **main**, folder **/ (root)**, and save.
4. After a minute the app is at `https://<your-username>.github.io/microbit-outbreak/`.

GitHub Pages uses HTTPS, which Web Serial requires. Open the page in **Chrome or Edge**.

## Run it locally

```bash
python3 -m http.server 8000
```

Then open <http://localhost:8000>. Engine tests are at <http://localhost:8000/tests/>.

Click **Start demo** on the Setup tab to try everything without micro:bits. Add `?speed=20` to the address to run the live clock and the demo students 20× faster.

## Radio and serial protocol

Radio packets (MakeCode `radio.sendBuffer`, group 73, max 19 bytes):

| Type | Bytes |
|---|---|
| 1 HELLO | `1, serial(int32)` from a player without a number |
| 2 ASSIGN | `2, serial(int32), id` from the gateway |
| 3 BEACON | `3, id` from each player, about once a second |
| 4 REPORT | `4, id, seq, (neighbour id, −rssi) × up to 8` from each player every 5 s |
| 5 STATE | `5, mode, running, 2 bits per id (S=0 E=1 I=2 R=3)` from the gateway, repeated every second |
| 6 RENUMBER | `6`: all players drop their number |
| 7 FLAGS | `7, 2 bits per id (1=vaccinated 2=mask 3=both)` from the gateway, sent with every STATE |

Serial lines (115200 baud): gateway → app `G,READY,<version>` · `H,<serial>` · `R,<id>,<seq>,<id>:<rssi>,…`; app → gateway `P` · `A,<serial>,<id>` · `S,<mode>,<running>,<states>,<flags>` · `N`. The app leaves out `<flags>` if the gateway is version 1 (plain `G,READY`).

## Saved session format

```json
{ "version": 2, "name": "...", "windowSec": 5, "startPresent": [1,2,3],
  "windows": [ { "present": [1,2,3], "edges": [[1,2,-58], [2,3,-71]] } ],
  "params": { "model": "SEIR", "pContact": 0.5, "...": "..." },
  "events": [ { "step": 24, "type": "params", "changes": { "pContact": 0.2 } },
              { "step": 36, "type": "vaccinate", "ids": [3, 7] } ],
  "seed": 123456, "patientZero": [2] }
```

Each window is 5 s. An edge stores the strongest signal heard between two micro:bits (in either direction) during that window. Raw signal strengths are kept, so the contact threshold can be changed later.

`params` are the settings at the start. `events` are the changes made during the game, each applied just before window `step`: `params`, `vaccinate`, `mask`, `unmask` or `infect`. Version 1 files have no `events` and still open.

# micro:bit Outbreak: teacher guide

Students carry micro:bits and walk around. The micro:bits measure who is close to whom using radio signal strength. The web app runs a disease (SEIR or SEIRS) on top of those real contacts. You see cases live on the projector. Afterwards you can replay the same contacts with a different disease and compare what happens.

---

## 1. What you need

| Item | How many |
|---|---|
| micro:bit V2 with a battery pack (2×AAA) | one per student (up to 63) |
| One extra micro:bit to act as the **gateway** + a USB **data** cable | 1 |
| Laptop with **Chrome or Edge** (Windows or Mac) | 1 |
| Projector or big screen | optional, but recommended |
| Small stickers and a pen | to number the micro:bits |

The gateway stays plugged into the laptop and does not take part in the game. Safari and Firefox can't talk to micro:bits over USB.

---

## 2. Make the two programs (once)

The code is in `microbit/player/main.ts` and `microbit/gateway/main.ts`.

For each of the two files:

1. Go to <https://makecode.microbit.org> and click **New Project**. Name it `outbreak-player` (or `outbreak-gateway`).
2. At the top, switch from **Blocks** to **JavaScript**.
3. Select everything in the editor, delete it, and paste in the contents of the file.
4. Click **Download**. You get a `.hex` file (e.g. `microbit-outbreak-player.hex`).

Keep both `.hex` files. You only need to redo this if the code changes. Changing disease settings never needs new code.

> The programs won't convert back to Blocks, because they use buffers and background loops. Students can still read the JavaScript.

## 3. Put the programs on the micro:bits (once)

1. Plug a micro:bit into the laptop with USB. It appears as a drive called **MICROBIT**.
2. Drag **`outbreak-player.hex`** onto the drive. The yellow light flashes; wait until it stops.
3. Repeat for every student micro:bit.
4. Drag **`outbreak-gateway.hex`** onto **one** spare micro:bit. It shows a **G**. Label it "GATEWAY".

Tip: in MakeCode you can instead click the **…** next to Download and choose **Connect device**. MakeCode then downloads straight onto a plugged-in micro:bit.

## 4. Number the micro:bits (first time only)

1. Open the app (your GitHub Pages address, see the README) in Chrome or Edge.
2. Plug in the gateway and click **Connect gateway**. Choose the micro:bit in the pop-up.
3. Switch the student micro:bits on **one at a time**. Each one shows **?**, then scrolls the number it was given: 1, 2, 3…
4. Put a sticker with that number on the back.

The app remembers each micro:bit's number, in this browser on this laptop, so a board gets the same number every lesson. Press **button A** on a micro:bit to see its number again. "Re-number all" on the Setup tab starts numbering from scratch.

---

## 5. Running a lesson

### Before students arrive
1. Put fresh batteries in. Plug in the gateway and open the app, then click **Connect gateway**.
2. Switch on all the micro:bits. On the **Setup** tab, check that every number shows up and none says "silent".
3. **Calibrate the contact distance.** Pick two micro:bits in the "Contact distance" box. Have two people hold them at the distance you want to count as "close" (say 1.5 m, held at chest height, as students will carry them). Wait about 10 seconds for the reading to settle, then click **Use this as the contact threshold**. Do this once per room. Bodies block radio, so it is a rough guide, not a ruler.
4. Choose the disease settings (see below). The defaults are a good start.

### The game
1. Hand out the micro:bits. Students hold them, or hang them on a lanyard, facing outwards.
2. Go to the **Live** tab and click **▶ Start outbreak**. One random person starts infectious.
3. Students walk around and mingle. At the default speed, 1 minute is 1 day, so 10–15 minutes is a whole outbreak.
4. Choose what the micro:bits show, at any time:
   - **Show state:** everyone sees their own state.
   - **Symptoms only:** people who are Exposed still look healthy. This is good for talking about silent spread.
   - **Hidden:** just a blinking dot. Nobody knows until **Reveal!**
5. Click **■ Stop & save** when you're done. The game, including every contact, is saved in the browser.
6. **Clear screens** stops the micro:bits showing disease states.

### What the micro:bit screens mean
| Screen | Meaning |
|---|---|
| ? | Waiting for a number (gateway not connected?) |
| Smiley | Has a number, no game running |
| Single dot | Healthy (Susceptible) |
| Plain face | Exposed: caught it but not spreading yet |
| Sad face | Infectious: can spread it |
| Tick | Recovered |
| Blinking corner dot | Screens hidden |

### Afterwards: "What if…?"
Open the **What if…?** tab. It loads the game you just played. Change any setting and click **Run simulations**. The app replays the disease on **exactly the same contacts** many times (200 by default) and shows:

- **The middle line:** the typical outcome.
- **The shaded band:** where most runs ended up (10–90 %). With only 10 students the band is wide: chance matters a lot in small groups. More micro:bits make it narrower.
- **The dashed line:** what actually happened live.
- **Tiles:** people infected, the biggest number sick at once, the peak day, how many people patient zero infected, and how often the outbreak fizzled out.
- **📌 Keep for comparison:** keeps the current result on the chart, then change a setting and run again.
- **Who met whom:** the contact network. Thicker grey lines mean more time together. Black arrows show who infected whom. Use the slider or ▶ to watch it spread; hover over a circle for details.

Use **Download** to keep a game as a file, for example to use it with another class, and **Open file…** to load it again. Browser storage holds only a few games when you have 50 micro:bits, so download the ones you want to keep.

### Experiments to try
| Question | What to change |
|---|---|
| What if we kept our distance? | Raise "How close counts as contact" (e.g. −65 → −58) |
| What if it were more or less catchy? | "Chance of catching it per day" |
| What if people stayed home sooner? | Shorten "Days you can spread it" |
| Why is silent spread dangerous? | Increase "Days before you can spread it" and play with screens on **Symptoms only** |
| Can it come back? | Switch to **SEIRS** and shorten "Days immunity lasts" |
| Does the starting person matter? | Tick or untick "Same patient zero as live" |

---

## 6. The settings

| Setting | Meaning | Default |
|---|---|---|
| Can people catch it again? | SEIR (immune for good) or SEIRS (immunity wears off) | SEIR |
| Chance of catching it per day near an infectious person | Probability of infection for one full day of close contact with one infectious person | 0.5 |
| Days before you can spread it | Average latent period (E → I) | 2 |
| Days you can spread it | Average infectious period (I → R) | 3 |
| Days immunity lasts | Average immune period (R → S), SEIRS only | 5 |
| How close counts as contact | Signal strength threshold in dBm. Closer to 0 means people must be closer. | −65 |
| Real seconds per simulated day | Time scale | 60 |
| People infected at the start | Chosen at random | 1 |

The live-game settings are locked while a game is running. The contact threshold can still be changed afterwards in "What if…?", because the app keeps the raw signal strengths.

### How the model works (for the curious)
- Time moves in steps of one window: 5 real seconds, which is 1/12 of a day at the default speed.
- In each window, two people are **in contact** if either micro:bit heard the other at or above the threshold.
- A healthy person in contact with *n* infectious people catches it with probability **1 − (1 − p)^(n × Δt)**. Here *p* is the chance per day and Δt is the window length in days.
- Moving from Exposed to Infectious, from Infectious to Recovered, and (in SEIRS) from Recovered to Healthy happens at random, with the average times above (exponential durations, as in the textbook SEIR model).
- The live game and the replays use the same code. Replaying with the live settings and random seed reproduces the live game exactly.

---

## 7. First test with 2–3 micro:bits (checklist)

- [ ] The gateway shows **G**. The app says "Connected: micro:bit gateway".
- [ ] Each player shows **?**, then scrolls a number. It appears on the Setup tab.
- [ ] The Setup tab says "hears 1" (or 2) under each micro:bit.
- [ ] Calibration: the dBm value goes up (towards 0) as two micro:bits move closer, and down as they move apart.
- [ ] Start a game. The micro:bit screens change from a smiley to a dot or sad face.
- [ ] **Symptoms only**, **Hidden** and **Reveal!** change the screens within about 1 second.
- [ ] Hold a healthy micro:bit next to an infectious one. Within a minute or two it should become Exposed (plain face). Briefly raise "Chance of catching it" to 1.0 to speed this up.
- [ ] Stop & save, then open "What if…?". The dashed live line matches what you saw.

## 8. Troubleshooting

| Problem | Fix |
|---|---|
| "Connect gateway" button is greyed out | Use Chrome or Edge on a laptop (not Safari or Firefox, not an iPad). |
| The micro:bit isn't in the pop-up list | Try another USB cable (some only charge). Unplug and replug the micro:bit. Close any other tab or app using it, such as MakeCode. |
| Players stay on **?** | The gateway isn't connected in the app, or the player and gateway have different `RADIO_GROUP` values. |
| A micro:bit shows "silent" | Its battery is flat, it is switched off, or it is too far from the gateway. Indoors, stay within about 20 m. |
| Two classes nearby interfere | Change `RADIO_GROUP` (e.g. 73 → 74) in **both** programs and re-flash one class's set. |
| Numbers got mixed up | Setup tab → **Re-number all**, then switch the micro:bits on one at a time again. |
| "Browser storage is full" | Download old games in "What if…?", then delete them. |

## 9. Limits

- Up to 63 micro:bits per game.
- Signal strength is a rough distance measure. Bodies, walls and the way the micro:bit is held all change it. Calibrate in the room you'll use.
- Every micro:bit's reports go through the gateway by radio, so keep the game within range of the laptop.
- For testing without hardware, the Setup tab has a **demo mode** with simulated students. Adding `?speed=10` to the address makes everything run 10× faster.

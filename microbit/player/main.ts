// micro:bit Outbreak - PLAYER (flash onto every student micro:bit)
//
// This micro:bit does not run the disease itself. It:
//   1. asks the app for a number (HELLO) until it gets one (ASSIGN),
//   2. beacons its number about once a second,
//   3. remembers the strongest signal heard from each other player,
//   4. every 5 seconds reports who it heard (REPORT) to the gateway, then forgets,
//   5. shows its disease state, and whether it is vaccinated or wearing a mask,
//      as broadcast by the app (STATE and FLAGS).
// Button A scrolls this micro:bit's number.

// ---- Settings (must match the gateway) ----
const RADIO_GROUP = 73      // change if two classes play at the same time (gateway too!)
const BEACON_MS = 1000      // how often to say "I'm here"
const REPORT_MS = 5000      // how often to report who was nearby (the app's window length)
const RSSI_FLOOR = -90      // ignore anything weaker than this (dBm)
const MAX_ID = 64

// ---- Message types ----
const T_HELLO = 1
const T_ASSIGN = 2
const T_BEACON = 3
const T_REPORT = 4
const T_STATE = 5
const T_RENUMBER = 6
const T_FLAGS = 7

// ---- Display modes (chosen in the app) ----
const MODE_SHOW = 0
const MODE_SYMPTOMS = 1
const MODE_HIDDEN = 2

const mySerial = control.deviceSerialNumber()
let myId = 0
let seq = 0
let diseaseState = 0        // 0 S, 1 E, 2 I, 3 R
let vaccinated = false
let masked = false
let displayMode = MODE_SHOW
let running = false
let busyScrolling = false
let blink = false

// Strongest RSSI heard from each id during the current report window (0 = not heard)
let heard: number[] = []
for (let i = 0; i < MAX_ID; i++) heard.push(0)

const imgNoId = images.createImage(`
    . # # # .
    . . . # .
    . . # # .
    . . . . .
    . . # . .
    `)
const imgReady = images.createImage(`
    . . . . .
    . # . # .
    . . . . .
    # . . . #
    . # # # .
    `)
const imgS = images.createImage(`
    . . . . .
    . . . . .
    . . # . .
    . . . . .
    . . . . .
    `)
const imgE = images.createImage(`
    . . . . .
    . # . # .
    . . . . .
    . # # # .
    . . . . .
    `)
const imgI = images.createImage(`
    . . . . .
    . # . # .
    . . . . .
    . # # # .
    # . . . #
    `)
const imgR = images.createImage(`
    . . . . .
    . . . . #
    . . . # .
    # . # . .
    . # . . .
    `)

const imgVaccinated = images.createImage(`
    # # # # #
    # . . . #
    # . . . #
    . # . # .
    . . # . .
    `)
const imgMask = images.createImage(`
    . . . . .
    # # # # #
    . # # # .
    . # # # .
    . . . . .
    `)

radio.setGroup(RADIO_GROUP)
radio.setTransmitPower(7)

radio.onReceivedBuffer(function (buf: Buffer) {
    const type = buf[0]
    if (type == T_BEACON) {
        if (myId == 0) return
        const id = buf[1]
        const rssi = radio.receivedPacket(RadioPacketProperty.SignalStrength)
        if (id > 0 && id < MAX_ID && id != myId && rssi >= RSSI_FLOOR) {
            if (heard[id] == 0 || rssi > heard[id]) heard[id] = rssi
        }
    } else if (type == T_ASSIGN) {
        if (buf.length >= 6 && buf.getNumber(NumberFormat.Int32LE, 1) == mySerial) {
            const newId = buf[5]
            if (newId != myId) {
                myId = newId
                showMyNumber()
            }
        }
    } else if (type == T_STATE) {
        displayMode = buf[1]
        running = (buf[2] & 1) == 1
        if (myId > 0) {
            const v = myTwoBits(buf, 3)
            if (v >= 0) diseaseState = v
        }
    } else if (type == T_FLAGS) {
        const v = myId > 0 ? myTwoBits(buf, 1) : 0
        vaccinated = v == 1 || v == 3
        masked = v == 2 || v == 3
    } else if (type == T_RENUMBER) {
        myId = 0
    }
})

// This player's 2-bit value in a packet that has `header` bytes before the values, or -1 if it isn't there.
function myTwoBits(buf: Buffer, header: number): number {
    const idx = myId - 1
    const byteIndex = header + (idx >> 2)
    if (byteIndex >= buf.length) return -1
    return (buf[byteIndex] >> ((idx & 3) * 2)) & 3
}

function showMyNumber() {
    busyScrolling = true
    basic.showNumber(myId)
    busyScrolling = false
}

input.onButtonPressed(Button.A, function () {
    if (myId > 0) showMyNumber()
})

// Beacon (or ask for a number) about once a second, with jitter so players don't collide.
control.inBackground(function () {
    while (true) {
        if (myId == 0) {
            const hello = pins.createBuffer(5)
            hello[0] = T_HELLO
            hello.setNumber(NumberFormat.Int32LE, 1, mySerial)
            radio.sendBuffer(hello)
            basic.pause(1500 + randint(0, 1000))
        } else {
            const beacon = pins.createBuffer(2)
            beacon[0] = T_BEACON
            beacon[1] = myId
            radio.sendBuffer(beacon)
            basic.pause(BEACON_MS - 200 + randint(0, 400))
        }
    }
})

// Every REPORT_MS, send who we heard (8 neighbours per packet) and start again.
// An empty report is still sent: it tells the app this micro:bit is alive.
control.inBackground(function () {
    basic.pause(randint(0, REPORT_MS))
    while (true) {
        basic.pause(REPORT_MS)
        if (myId == 0) continue
        let ids: number[] = []
        let rssis: number[] = []
        for (let id = 1; id < MAX_ID; id++) {
            if (heard[id] != 0) {
                ids.push(id)
                rssis.push(heard[id])
                heard[id] = 0
            }
        }
        seq = (seq + 1) % 256
        let start = 0
        do {
            const n = Math.min(8, ids.length - start)
            const report = pins.createBuffer(3 + 2 * n)
            report[0] = T_REPORT
            report[1] = myId
            report[2] = seq
            for (let k = 0; k < n; k++) {
                report[3 + 2 * k] = ids[start + k]
                report[4 + 2 * k] = -rssis[start + k]
            }
            radio.sendBuffer(report)
            start += n
            if (start < ids.length) basic.pause(20 + randint(0, 60))
        } while (start < ids.length)
    }
})

// Screen
basic.forever(function () {
    if (busyScrolling) {
        basic.pause(100)
        return
    }
    blink = !blink
    if (myId == 0) {
        imgNoId.showImage(0, 0)
    } else if (!running) {
        imgReady.showImage(0, 0)
    } else if (displayMode == MODE_HIDDEN) {
        basic.clearScreen()
        if (blink) led.plot(4, 4)
    } else if (masked && blink) {
        imgMask.showImage(0, 0)     // takes turns with the state below
    } else if (vaccinated) {
        imgVaccinated.showImage(0, 0)
    } else {
        let s = diseaseState
        if (displayMode == MODE_SYMPTOMS && s == 1) s = 0   // exposed looks healthy
        if (s == 0) imgS.showImage(0, 0)
        else if (s == 1) imgE.showImage(0, 0)
        else if (s == 2) imgI.showImage(0, 0)
        else imgR.showImage(0, 0)
    }
    basic.pause(500)
})

// micro:bit Outbreak - GATEWAY (flash onto ONE micro:bit, plug it into the laptop)
//
// Translates between radio (players) and USB serial (the web app). It does not play.
//
// Serial to the app (one line each):
//   G,READY,<version>            gateway started / answered a ping
//   H,<serial>                   a player without a number said hello
//   R,<id>,<seq>,<id>:<rssi>,... a player's report of who it heard (rssi in dBm, negative)
// Serial from the app:
//   P                            ping
//   A,<serial>,<id>              give that player a number
//   S,<mode>,<running>,<states>,<flags>  one digit 0-3 per id in each list, starting at id 1
//                                states: 0 S, 1 E, 2 I, 3 R. flags: 1 vaccinated, 2 mask, 3 both
//   N                            all players forget their numbers and say hello again

const VERSION = 2           // goes up when the app needs a newer gateway
const RADIO_GROUP = 73      // must match the players
const T_HELLO = 1
const T_ASSIGN = 2
const T_REPORT = 4
const T_STATE = 5
const T_RENUMBER = 6
const T_FLAGS = 7

let stateBuf: Buffer = null
let flagsBuf: Buffer = null

serial.redirectToUSB()
serial.setBaudRate(BaudRate.BaudRate115200)
// A whole line must fit in this buffer or the end of it is lost. The S line is the longest:
// about 135 characters with 63 players. 254 is the most MakeCode allows.
serial.setRxBufferSize(254)
radio.setGroup(RADIO_GROUP)
radio.setTransmitPower(7)
basic.showString("G")
serial.writeLine("G,READY," + VERSION)

radio.onReceivedBuffer(function (buf: Buffer) {
    const type = buf[0]
    if (type == T_HELLO && buf.length >= 5) {
        serial.writeLine("H," + buf.getNumber(NumberFormat.Int32LE, 1))
    } else if (type == T_REPORT && buf.length >= 3) {
        let line = "R," + buf[1] + "," + buf[2]
        for (let i = 3; i + 1 < buf.length; i += 2) {
            line = line + "," + buf[i] + ":" + (-buf[i + 1])
        }
        serial.writeLine(line)
        led.toggle(4, 4)
    }
})

// Pack one digit 0-3 per player into 2 bits each, after `header` empty bytes.
function packDigits(digits: string, header: number): Buffer {
    const nBytes = Math.min(16, (digits.length + 3) >> 2)
    const buf = pins.createBuffer(header + nBytes)
    for (let i = 0; i < digits.length && i < 64; i++) {
        const v = parseInt(digits.charAt(i)) & 3
        buf[header + (i >> 2)] = buf[header + (i >> 2)] | (v << ((i & 3) * 2))
    }
    return buf
}

serial.onDataReceived(serial.delimiters(Delimiters.NewLine), function () {
    const line = serial.readUntil(serial.delimiters(Delimiters.NewLine)).trim()
    const parts = line.split(",")
    const cmd = parts[0]
    if (cmd == "P") {
        serial.writeLine("G,READY," + VERSION)
    } else if (cmd == "A" && parts.length >= 3) {
        const buf = pins.createBuffer(6)
        buf[0] = T_ASSIGN
        buf.setNumber(NumberFormat.Int32LE, 1, parseInt(parts[1]))
        buf[5] = parseInt(parts[2])
        radio.sendBuffer(buf)
    } else if (cmd == "S" && parts.length >= 5) {
        const states = packDigits(parts[3], 3)
        states[0] = T_STATE
        states[1] = parseInt(parts[1])
        states[2] = parseInt(parts[2])
        const flags = packDigits(parts[4], 1)
        flags[0] = T_FLAGS
        stateBuf = states
        flagsBuf = flags
        sendState()
    } else if (cmd == "N") {
        const buf = pins.createBuffer(1)
        buf[0] = T_RENUMBER
        for (let k = 0; k < 3; k++) {
            radio.sendBuffer(buf)
            basic.pause(100)
        }
    }
})

function sendState() {
    if (!stateBuf) return
    radio.sendBuffer(stateBuf)
    radio.sendBuffer(flagsBuf)
}

// Repeat the latest state every second, so players that missed it catch up.
basic.forever(function () {
    sendState()
    basic.pause(1000)
})

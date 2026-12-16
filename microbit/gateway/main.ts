// micro:bit Outbreak - GATEWAY (flash onto ONE micro:bit, plug it into the laptop)
//
// Translates between radio (players) and USB serial (the web app). It does not play.
//
// Serial to the app (one line each):
//   G,READY                      gateway started / answered a ping
//   H,<serial>                   a player without a number said hello
//   R,<id>,<seq>,<id>:<rssi>,... a player's report of who it heard (rssi in dBm, negative)
// Serial from the app:
//   P                            ping
//   A,<serial>,<id>              give that player a number
//   S,<mode>,<running>,<digits>  disease states: one digit 0-3 per id, starting at id 1
//   N                            all players forget their numbers and say hello again

const RADIO_GROUP = 73      // must match the players
const T_HELLO = 1
const T_ASSIGN = 2
const T_REPORT = 4
const T_STATE = 5
const T_RENUMBER = 6

let stateBuf: Buffer = null

serial.redirectToUSB()
serial.setBaudRate(BaudRate.BaudRate115200)
radio.setGroup(RADIO_GROUP)
radio.setTransmitPower(7)
basic.showString("G")
serial.writeLine("G,READY")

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

serial.onDataReceived(serial.delimiters(Delimiters.NewLine), function () {
    const line = serial.readUntil(serial.delimiters(Delimiters.NewLine)).trim()
    const parts = line.split(",")
    const cmd = parts[0]
    if (cmd == "P") {
        serial.writeLine("G,READY")
    } else if (cmd == "A" && parts.length >= 3) {
        const buf = pins.createBuffer(6)
        buf[0] = T_ASSIGN
        buf.setNumber(NumberFormat.Int32LE, 1, parseInt(parts[1]))
        buf[5] = parseInt(parts[2])
        radio.sendBuffer(buf)
    } else if (cmd == "S" && parts.length >= 4) {
        const digits = parts[3]
        const nBytes = Math.min(16, (digits.length + 3) >> 2)
        const buf = pins.createBuffer(3 + nBytes)
        buf[0] = T_STATE
        buf[1] = parseInt(parts[1])
        buf[2] = parseInt(parts[2])
        for (let i = 0; i < digits.length && i < 64; i++) {
            const v = parseInt(digits.charAt(i)) & 3
            buf[3 + (i >> 2)] = buf[3 + (i >> 2)] | (v << ((i & 3) * 2))
        }
        stateBuf = buf
        radio.sendBuffer(buf)
    } else if (cmd == "N") {
        const buf = pins.createBuffer(1)
        buf[0] = T_RENUMBER
        for (let k = 0; k < 3; k++) {
            radio.sendBuffer(buf)
            basic.pause(100)
        }
    }
})

// Repeat the latest state every second, so players that missed it catch up.
basic.forever(function () {
    if (stateBuf) radio.sendBuffer(stateBuf)
    basic.pause(1000)
})

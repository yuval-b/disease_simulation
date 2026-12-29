// Talks to the gateway micro:bit over USB (Web Serial, Chrome/Edge only).
// The demo gateway (demo.js) has the same shape: connect(), send(line), close(), onLine, onClose.

export function serialSupported() {
  return 'serial' in navigator;
}

export class SerialGateway {
  constructor() {
    this.onLine = () => {};
    this.onClose = () => {};
    this.label = 'micro:bit gateway';
  }

  async connect() {
    // 0x0d28 = the micro:bit's USB vendor id, so only micro:bits are offered.
    this.port = await navigator.serial.requestPort({ filters: [{ usbVendorId: 0x0d28 }] });
    await this.port.open({ baudRate: 115200 });
    this.writer = this.port.writable.getWriter();
    this.reading = this.readLoop();
    await this.send('P');
  }

  async readLoop() {
    const decoder = new TextDecoder();
    let buffer = '';
    this.reader = this.port.readable.getReader();
    try {
      while (true) {
        const { value, done } = await this.reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let i;
        while ((i = buffer.indexOf('\n')) >= 0) {
          const line = buffer.slice(0, i).trim();
          buffer = buffer.slice(i + 1);
          if (line) this.onLine(line);
        }
      }
    } catch (e) {
      console.warn('Serial read stopped:', e);
    } finally {
      this.reader.releaseLock();
      this.onClose();
    }
  }

  send(line) {
    return this.writer.write(new TextEncoder().encode(line + '\n'));
  }

  async close() {
    try {
      await this.reader?.cancel();
      await this.reading;
      this.writer?.releaseLock();
      await this.port?.close();
    } catch (e) {
      console.warn('Serial close:', e);
    }
  }
}

// Parse one line from the gateway (see microbit/gateway/main.ts for the format).
export function parseLine(line) {
  const parts = line.split(',');
  switch (parts[0]) {
    case 'G': return { type: 'ready', version: Number(parts[2]) || 1 };
    case 'H': return { type: 'hello', serial: parseInt(parts[1], 10) };
    case 'R': {
      const pairs = [];
      for (const p of parts.slice(3)) {
        const [id, rssi] = p.split(':').map(Number);
        if (id > 0 && Number.isFinite(rssi)) pairs.push([id, rssi]);
      }
      return { type: 'report', id: Number(parts[1]), seq: Number(parts[2]), pairs };
    }
    default: return { type: 'unknown', line };
  }
}

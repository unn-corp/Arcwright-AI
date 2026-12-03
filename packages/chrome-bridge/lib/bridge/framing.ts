import { MAX_CHROME_TO_NATIVE_BYTES, MAX_NATIVE_TO_CHROME_BYTES } from "../protocol/constants.js";

export function encodeNativeMessage(
  payload: unknown,
  maxBytes: number = MAX_NATIVE_TO_CHROME_BYTES,
): Buffer {
  const json = JSON.stringify(payload);
  const body = Buffer.from(json, "utf8");
  if (body.length > maxBytes) {
    throw new Error(
      `Native message payload (${body.length} bytes) exceeds limit of ${maxBytes} bytes.`,
    );
  }
  const header = Buffer.allocUnsafe(4);
  header.writeUInt32LE(body.length, 0);
  return Buffer.concat([header, body]);
}

export class NativeMessageDecoder {
  private buffer: Buffer = Buffer.alloc(0);
  private readonly maxBytes: number;

  constructor(maxBytes: number = MAX_CHROME_TO_NATIVE_BYTES) {
    this.maxBytes = maxBytes;
  }

  push(chunk: Buffer): unknown[] {
    this.buffer = this.buffer.length === 0 ? chunk : Buffer.concat([this.buffer, chunk]);
    const messages: unknown[] = [];

    while (this.buffer.length >= 4) {
      const length = this.buffer.readUInt32LE(0);
      if (length > this.maxBytes) {
        this.buffer = Buffer.alloc(0);
        throw new Error(`Incoming native message (${length} bytes) exceeds limit of ${this.maxBytes} bytes.`);
      }
      if (this.buffer.length < 4 + length) {
        break;
      }
      const body = this.buffer.subarray(4, 4 + length).toString("utf8");
      this.buffer = this.buffer.subarray(4 + length);
      messages.push(JSON.parse(body) as unknown);
    }

    return messages;
  }
}

export function encodeNdjsonLine(payload: unknown): string {
  return `${JSON.stringify(payload)}\n`;
}

export class NdjsonDecoder {
  private remainder = "";
  private readonly maxLineBytes: number;

  constructor(maxLineBytes: number = MAX_CHROME_TO_NATIVE_BYTES) {
    this.maxLineBytes = maxLineBytes;
  }

  push(chunk: Buffer | string): unknown[] {
    const text = typeof chunk === "string" ? chunk : chunk.toString("utf8");
    this.remainder += text;
    if (Buffer.byteLength(this.remainder, "utf8") > this.maxLineBytes && !this.remainder.includes("\n")) {
      this.remainder = "";
      throw new Error(`NDJSON line exceeds maximum allowed size (${this.maxLineBytes} bytes).`);
    }

    const messages: unknown[] = [];
    let newlineIndex = this.remainder.indexOf("\n");
    while (newlineIndex !== -1) {
      const line = this.remainder.slice(0, newlineIndex).trim();
      this.remainder = this.remainder.slice(newlineIndex + 1);
      if (line.length > 0) {
        messages.push(JSON.parse(line) as unknown);
      }
      newlineIndex = this.remainder.indexOf("\n");
    }
    return messages;
  }
}

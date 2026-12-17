import { describe, expect, it } from "vitest";
import {
  NativeMessageDecoder,
  NdjsonDecoder,
  encodeNativeMessage,
  encodeNdjsonLine,
} from "../lib/bridge/framing.js";

describe("Native Messaging framing", () => {
  it("round-trips multi-byte UTF-8 payloads across arbitrary chunk splits", () => {
    const first = { id: "1", text: "café — 東京 🛒" };
    const second = { id: "2", ok: true, count: 42 };
    const wire = Buffer.concat([encodeNativeMessage(first), encodeNativeMessage(second)]);

    const decoder = new NativeMessageDecoder();
    const out: unknown[] = [];
    for (let i = 0; i < wire.length; i += 3) {
      out.push(...decoder.push(wire.subarray(i, i + 3)));
    }

    expect(out).toEqual([first, second]);
  });

  it("rejects outbound and inbound payloads exceeding byte limits", () => {
    expect(() => encodeNativeMessage({ blob: "x".repeat(200) }, 64)).toThrow(/exceeds limit/);

    const oversizedHeader = Buffer.alloc(4);
    oversizedHeader.writeUInt32LE(1024, 0);
    const decoder = new NativeMessageDecoder(128);
    expect(() => decoder.push(oversizedHeader)).toThrow(/exceeds limit/);
  });
});

describe("NDJSON framing", () => {
  it("parses split lines and ignores empty lines", () => {
    const decoder = new NdjsonDecoder();
    const wire = `\n${encodeNdjsonLine({ a: 1 })}\n${encodeNdjsonLine({ b: 2 })}`;
    const part1 = decoder.push(wire.slice(0, 7));
    const part2 = decoder.push(wire.slice(7));
    expect([...part1, ...part2]).toEqual([{ a: 1 }, { b: 2 }]);
  });
});

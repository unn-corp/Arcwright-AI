import crypto from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import type { Readable, Writable } from "node:stream";
import {
  isBridgeRequest,
  isBridgeResponse,
  type BridgeRequest,
  type BridgeResponse,
} from "../protocol/index.js";
import {
  NativeMessageDecoder,
  NdjsonDecoder,
  encodeNativeMessage,
  encodeNdjsonLine,
} from "./framing.js";
import { getSocketDir, safeUnlink } from "./socket-dir.js";

export interface NativeHostOptions {
  readonly input: Readable;
  readonly output: Writable;
  readonly socketDir?: string;
  readonly socketFileName?: string;
  readonly requestTimeoutMs?: number;
}

interface PendingClientCall {
  readonly originalId: string;
  readonly socket: net.Socket;
  readonly timer: ReturnType<typeof setTimeout>;
}

export class NativeHostBridge {
  readonly socketPath: string;
  private readonly input: Readable;
  private readonly output: Writable;
  private readonly requestTimeoutMs: number;
  private readonly nativeDecoder = new NativeMessageDecoder();
  private readonly pending = new Map<string, PendingClientCall>();
  private server: net.Server | null = null;
  private closed = false;
  private profileId: string | null = null;
  private profileLabel: string | null = null;

  constructor(options: NativeHostOptions) {
    this.input = options.input;
    this.output = options.output;
    this.requestTimeoutMs = options.requestTimeoutMs ?? 65_000;
    const dir = getSocketDir(options.socketDir);
    const fileName =
      options.socketFileName ??
      `chrome-${process.pid}-${crypto.randomBytes(4).toString("hex")}.sock`;
    this.socketPath = path.join(dir, fileName);
  }

  getProfileMetadata(): { readonly profileId: string | null; readonly profileLabel: string | null } {
    return { profileId: this.profileId, profileLabel: this.profileLabel };
  }

  async start(): Promise<void> {
    safeUnlink(this.socketPath);

    this.server = net.createServer((socket) => {
      this.handleClientConnection(socket);
    });

    await new Promise<void>((resolve, reject) => {
      const srv = this.server!;
      srv.once("error", reject);
      srv.listen(this.socketPath, () => {
        srv.off("error", reject);
        try {
          fs.chmodSync(this.socketPath, 0o600);
        } catch {
          // Best-effort.
        }
        resolve();
      });
    });

    this.input.on("data", this.onNativeData);
    this.input.on("end", this.onNativeEnd);
    this.input.on("close", this.onNativeEnd);
    this.input.on("error", this.onNativeEnd);
  }

  private readonly onNativeData = (chunk: Buffer | string): void => {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    let messages: unknown[];
    try {
      messages = this.nativeDecoder.push(buf);
    } catch {
      return;
    }

    for (const msg of messages) {
      if (this.isHelloMessage(msg)) {
        this.profileId = msg.profileId;
        this.profileLabel = msg.profileLabel;
        continue;
      }
      if (isBridgeResponse(msg)) {
        const entry = this.pending.get(msg.id);
        if (!entry) continue;
        this.pending.delete(msg.id);
        clearTimeout(entry.timer);
        const forwarded: BridgeResponse = msg.ok
          ? { id: entry.originalId, ok: true, result: msg.result }
          : { id: entry.originalId, ok: false, error: msg.error };
        if (!entry.socket.destroyed) {
          entry.socket.write(encodeNdjsonLine(forwarded));
        }
      }
    }
  };

  private readonly onNativeEnd = (): void => {
    void this.close();
  };

  private isHelloMessage(
    value: unknown,
  ): value is { readonly type: "hello"; readonly profileId: string; readonly profileLabel: string } {
    if (typeof value !== "object" || value === null) return false;
    const rec = value as Record<string, unknown>;
    return (
      rec["type"] === "hello" &&
      typeof rec["profileId"] === "string" &&
      typeof rec["profileLabel"] === "string"
    );
  }

  private handleClientConnection(socket: net.Socket): void {
    const decoder = new NdjsonDecoder();

    socket.on("data", (chunk) => {
      let messages: unknown[];
      try {
        messages = decoder.push(chunk);
      } catch (err) {
        socket.write(
          encodeNdjsonLine({
            id: "unknown",
            ok: false,
            error: {
              code: "PROTOCOL_ERROR",
              message: err instanceof Error ? err.message : String(err),
            },
          }),
        );
        return;
      }

      for (const raw of messages) {
        if (!isBridgeRequest(raw)) continue;
        this.forwardRequestToChrome(raw, socket);
      }
    });

    socket.on("close", () => {
      for (const [wireId, entry] of this.pending.entries()) {
        if (entry.socket === socket) {
          clearTimeout(entry.timer);
          this.pending.delete(wireId);
        }
      }
    });
  }

  private forwardRequestToChrome(request: BridgeRequest, socket: net.Socket): void {
    if (this.closed) {
      socket.write(
        encodeNdjsonLine({
          id: request.id,
          ok: false,
          error: { code: "BRIDGE_CLOSED", message: "Chrome native host is closing." },
        }),
      );
      return;
    }

    const wireId = crypto.randomUUID();
    const timer = setTimeout(() => {
      this.pending.delete(wireId);
      if (!socket.destroyed) {
        socket.write(
          encodeNdjsonLine({
            id: request.id,
            ok: false,
            error: {
              code: "TIMEOUT",
              message: `Chrome extension did not respond within ${this.requestTimeoutMs}ms.`,
            },
          }),
        );
      }
    }, this.requestTimeoutMs);

    this.pending.set(wireId, {
      originalId: request.id,
      socket,
      timer,
    });

    try {
      const payload = encodeNativeMessage({
        id: wireId,
        method: request.method,
        ...(request.params !== undefined ? { params: request.params } : {}),
      });
      this.output.write(payload);
    } catch (err) {
      clearTimeout(timer);
      this.pending.delete(wireId);
      if (!socket.destroyed) {
        socket.write(
          encodeNdjsonLine({
            id: request.id,
            ok: false,
            error: {
              code: "ENCODE_ERROR",
              message: err instanceof Error ? err.message : String(err),
            },
          }),
        );
      }
    }
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;

    this.input.off("data", this.onNativeData);
    this.input.off("end", this.onNativeEnd);
    this.input.off("close", this.onNativeEnd);
    this.input.off("error", this.onNativeEnd);

    for (const [, entry] of this.pending) {
      clearTimeout(entry.timer);
      if (!entry.socket.destroyed) {
        entry.socket.write(
          encodeNdjsonLine({
            id: entry.originalId,
            ok: false,
            error: { code: "BRIDGE_CLOSED", message: "Chrome disconnected." },
          }),
        );
        entry.socket.end();
      }
    }
    this.pending.clear();

    if (this.server) {
      const srv = this.server;
      this.server = null;
      await new Promise<void>((resolve) => srv.close(() => resolve()));
    }

    safeUnlink(this.socketPath);
  }
}

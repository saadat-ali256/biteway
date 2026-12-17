import { io, type Socket } from "socket.io-client";
import { apiBaseUrl } from "@/services/apiClient";

let sharedSocket: Socket | null = null;
let refCount = 0;
let disconnectTimer: ReturnType<typeof setTimeout> | null = null;

export function acquireSharedSocket(): Socket {
  if (disconnectTimer !== null) {
    clearTimeout(disconnectTimer);
    disconnectTimer = null;
  }
  if (!sharedSocket) {
    sharedSocket = io(apiBaseUrl, {
      withCredentials: true,
      transports: ["websocket", "polling"],
      reconnection: true,
      reconnectionAttempts: Infinity,
      reconnectionDelay: 1000,
      reconnectionDelayMax: 15000
    });
  }
  refCount += 1;
  return sharedSocket;
}

export function releaseSharedSocket(): void {
  refCount = Math.max(0, refCount - 1);
  if (refCount === 0 && sharedSocket) {
    disconnectTimer = setTimeout(() => {
      if (refCount === 0 && sharedSocket) {
        sharedSocket.disconnect();
        sharedSocket = null;
      }
      disconnectTimer = null;
    }, 1500);
  }
}

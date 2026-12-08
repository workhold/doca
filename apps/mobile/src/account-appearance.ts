import { useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { AppState } from "react-native";
import { useAuth } from "./auth";

// React Native accepts request headers through the third constructor argument.
const NativeSocket = WebSocket as unknown as new (
  url: string, protocols: string[] | undefined, options: { headers: Record<string, string> },
) => WebSocket;

export function useAccountAppearanceSync() {
  const { session } = useAuth();
  const client = useQueryClient();
  const origin = session?.origin;
  const token = session?.token;
  useEffect(() => {
    if (!origin || !token) return;
    const url = origin.replace(/^http/, "ws") + "/api/v1/ws";
    let socket: WebSocket | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let retry = 0;
    const refresh = () => {
      void client.invalidateQueries({ queryKey: ["me", origin] });
    };
    const stop = () => {
      clearTimeout(timer);
      const previous = socket;
      socket = undefined;
      previous?.close();
    };
    function connect() {
      if (socket || AppState.currentState !== "active") return;
      const connection = new NativeSocket(url, undefined, { headers: { Origin: origin!, Authorization: `Bearer ${token}` } });
      socket = connection;
      connection.onmessage = ({ data }) => {
        if (socket !== connection || typeof data !== "string") return;
        try {
          const message: { type?: string } = JSON.parse(data);
          if (message.type === "ready") retry = 0;
          if (message.type === "ready" || message.type === "preferences.changed") refresh();
        } catch {
          // Notifications on this connection carry a JSON event envelope.
        }
      };
      connection.onclose = ({ code }) => {
        if (socket !== connection) return;
        socket = undefined;
        if (code === 4401) refresh();
        else timer = setTimeout(connect, Math.min(15000, 1000 * 2 ** retry++));
      };
    }
    const subscription = AppState.addEventListener("change", (state) => {
      if (state !== "active") {
        stop();
        return;
      }
      retry = 0;
      refresh();
      connect();
    });
    connect();
    return () => {
      subscription.remove();
      stop();
    };
  }, [client, origin, token]);
}

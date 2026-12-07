"use client";

import type { RealtimeChannel } from "@supabase/supabase-js";
import { useCallback, useEffect, useRef, useState } from "react";

import { ROOM_TOPIC } from "./config";
import type { Attempt, Targets } from "./practice";
import { supabase } from "./supabase";

export type RoomStatus = "connecting" | "live" | "offline";

/** The events the glasses, this app and the voice bridge exchange on the room channel. */
export interface RoomEvents {
  attempt: Attempt;
  targets: Targets;
  transcript: { text: string; final: boolean; source: "preview-bridge" };
}

type Handlers = { [E in keyof RoomEvents]?: (payload: RoomEvents[E]) => void };

/**
 * Joins the home's Realtime Broadcast channel, the same one the glasses use.
 * Handlers may change between renders without re-joining.
 */
export function useRoom(handlers: Handlers = {}) {
  const [status, setStatus] = useState<RoomStatus>("connecting");
  const channelRef = useRef<RealtimeChannel | null>(null);
  const handlersRef = useRef(handlers);

  useEffect(() => {
    handlersRef.current = handlers;
  });

  useEffect(() => {
    const client = supabase();
    const channel = client.channel(ROOM_TOPIC, { config: { broadcast: { self: false } } });

    for (const event of ["attempt", "targets", "transcript"] as const) {
      channel.on("broadcast", { event }, ({ payload }) => {
        (handlersRef.current[event] as ((p: unknown) => void) | undefined)?.(payload);
      });
    }

    channel.subscribe((state) => {
      if (state === "SUBSCRIBED") setStatus("live");
      else if (state === "CHANNEL_ERROR" || state === "TIMED_OUT" || state === "CLOSED") setStatus("offline");
    });
    channelRef.current = channel;

    return () => {
      channelRef.current = null;
      client.removeChannel(channel);
    };
  }, []);

  const send = useCallback(async <E extends keyof RoomEvents>(event: E, payload: RoomEvents[E]) => {
    const channel = channelRef.current;
    if (!channel) return false;
    const result = await channel.send({ type: "broadcast", event, payload });
    return result === "ok";
  }, []);

  return { status, send };
}

import type { Metadata } from "next";

import { VoiceBridge } from "@/components/VoiceBridge";

export const metadata: Metadata = {
  title: "Preview voice bridge",
  description: "Speak to the Lens while it runs in Lens Studio's preview.",
};

export default function BridgePage() {
  return <VoiceBridge />;
}

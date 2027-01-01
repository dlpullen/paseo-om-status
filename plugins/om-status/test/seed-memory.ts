import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

// Disposable sessions only. No prompts or model credentials needed.
export default function seedMemory(pi: ExtensionAPI) {
  pi.on("session_start", (_event, ctx) => {
    if (
      ctx.sessionManager
        .getBranch()
        .some(
          (entry) =>
            entry.type === "custom" && entry.customType === "test.source",
        )
    )
      return;
    pi.appendEntry("test.source", { secret: "not part of memory" });
    const coversUpToId = ctx.sessionManager.getLeafId();
    const observations = Array.from({ length: 7 }, (_, index) => ({
      id: String(index).padStart(12, "0"),
      content: index === 6 ? "Keep the blue theme" : `Note ${index}`,
      timestamp: "2026-11-25 13:00",
      relevance: "high",
      tokenCount: 8,
      sourceEntryIds: [coversUpToId],
    }));
    observations[4].content =
      "The user prefers a dark blue background for evening reading. Keep enough contrast for small text, use warmer colors for highlights, and remember the chosen theme when the app reopens.";
    observations[4].tokenCount = 38;
    observations[2].content =
      "Reading preferences: ".padEnd(1799, "Use a readable font. ") +
      "📖" +
      "Keep margins wide. ".repeat(100) +
      "End of observation.";
    observations[2].tokenCount = 912;
    pi.appendEntry("om.observations.recorded", { coversUpToId, observations });
    pi.appendEntry("om.observations.dropped", {
      coversUpToId,
      observationIds: [observations[5].id],
    });
    pi.appendEntry("om.reflections.recorded", {
      coversUpToId,
      reflections: [
        {
          id: "aaaaaaaaaaaa",
          content: "Color preferences matter",
          supportingObservationIds: [observations[6].id],
          tokenCount: 6,
        },
      ],
    });
  });
}

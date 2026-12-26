/** The eight topics of Settings, which sections each holds (in page order) and how an address such as /settings#goals maps onto them. */
export const TOPICS = [
  { id: "looks", name: "Looks", blurb: "How the app looks on this device.", sections: ["appearance"] },
  { id: "playing", name: "Playing", blurb: "Goals, scores and what the app suggests next.", sections: ["goals", "pick", "what-next", "bands", "achievements"] },
  { id: "library", name: "Library", blurb: "Platforms, tags, people and keeping your list clean.", sections: ["platforms", "platform-icons", "tags", "people", "duplicates", "data-check"] },
  { id: "steam", name: "Steam and launchers", blurb: "Where your play time comes from.", sections: ["steam", "time"] },
  { id: "lookups", name: "Lookups and prices", blurb: "What the app looks up online for you.", sections: ["sources", "art", "prices"] },
  { id: "notifications", name: "Notifications", blurb: "What the app tells you about.", sections: ["notifications"] },
  { id: "backup", name: "Backup and import", blurb: "Keep a copy, or bring games in.", sections: ["backup", "import", "activity", "start-fresh"] },
  { id: "account", name: "Account", blurb: "You, signing in, and about this app.", sections: ["profile", "api"] },
] as const;

export type Topic = (typeof TOPICS)[number];
export type TopicId = Topic["id"];
export type SectionId = Topic["sections"][number];

export const topicOfSection = (section: string): Topic | undefined => TOPICS.find((t) => (t.sections as readonly string[]).includes(section));

/** A section's address (every address the one long page had) or a topic's. Null for no hash or one we don't know: the topic list. */
export function resolveHash(hash: string): { topic: TopicId; section: SectionId | null } | null {
  const bySection = topicOfSection(hash);
  if (bySection) return { topic: bySection.id, section: hash as SectionId };
  const topic = TOPICS.find((t) => t.id === hash);
  return topic ? { topic: topic.id, section: null } : null;
}

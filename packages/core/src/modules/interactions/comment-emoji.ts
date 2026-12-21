/** Shared by the API validator and the host picker. The first row is for quick replies. */
export const commentEmoji: readonly string[] = [
  "👍",
  "👌",
  "✅",
  "🙏",
  "❤️",
  "😂",
  "🎉",
  "👏",
  "🤝",
  "👀",
  "💪",
  "🙌",
  "🌹",
  "🤗",
  "🥰",
  "😄",
  "😍",
  "😎",
  "🤔",
  "😅",
  "😮",
  "😭",
  "🥹",
  "👎",
  "💡",
  "🔥",
  "✨",
  "🚀",
  "🎯",
  "☕",
];

export type CommentReaction = {
  emoji: string;
  count: number;
  mine: boolean;
  names: string[];
};

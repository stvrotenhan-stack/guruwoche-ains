/**
 * Lokale Browser-Persistenz (localStorage) für Lernfortschritt, Fallsimulationen,
 * Checklisten, gemerkte Lernkarten (Spaced Repetition) und Nachtdienst-Modus.
 * Funktioniert komplett ohne Login oder Server-Datenbank.
 */

const STORAGE_KEY = "guruwoche_ains_state_v1";

const DEFAULT_STATE = {
  theme: "light", // "light" | "dark"
  roleFocus: "all", // "all" | "physician" | "nursing"
  completedTopics: {}, // { [topicId]: true }
  caseAnswers: {}, // { [topicId]: optionId }
  checklists: {}, // { [topicId]: { [stepId]: true } }
  bookmarkedCards: {}, // { [cardId]: true }
  cardSchedule: {}, // { [cardId]: { nextReview: timestampMs, level: number } }
};

function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return structuredClone(DEFAULT_STATE);
    const parsed = JSON.parse(raw);
    return {
      ...structuredClone(DEFAULT_STATE),
      ...parsed,
    };
  } catch {
    return structuredClone(DEFAULT_STATE);
  }
}

let state = loadState();

function saveState() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Private-browsing / quota fallback
  }
}

export const Store = {
  getTheme() {
    return state.theme;
  },
  setTheme(theme) {
    state.theme = theme;
    saveState();
  },

  getRoleFocus() {
    return state.roleFocus;
  },
  setRoleFocus(role) {
    state.roleFocus = role;
    saveState();
  },

  isTopicCompleted(topicId) {
    return Boolean(state.completedTopics[topicId]);
  },
  toggleTopicCompleted(topicId, forceValue = null) {
    const next = forceValue !== null ? forceValue : !state.completedTopics[topicId];
    if (next) state.completedTopics[topicId] = true;
    else delete state.completedTopics[topicId];
    saveState();
    return next;
  },

  getCaseAnswer(topicId) {
    return state.caseAnswers[topicId] || null;
  },
  setCaseAnswer(topicId, optionId) {
    if (optionId === null) delete state.caseAnswers[topicId];
    else state.caseAnswers[topicId] = optionId;
    saveState();
  },

  isChecklistStepDone(topicId, stepId) {
    return Boolean(state.checklists[topicId]?.[stepId]);
  },
  toggleChecklistStep(topicId, stepId) {
    if (!state.checklists[topicId]) state.checklists[topicId] = {};
    const next = !state.checklists[topicId][stepId];
    if (next) state.checklists[topicId][stepId] = true;
    else delete state.checklists[topicId][stepId];
    saveState();
    return next;
  },
  resetChecklist(topicId) {
    delete state.checklists[topicId];
    saveState();
  },

  isCardBookmarked(cardId) {
    return Boolean(state.bookmarkedCards[cardId]);
  },
  toggleCardBookmark(cardId) {
    const next = !state.bookmarkedCards[cardId];
    if (next) state.bookmarkedCards[cardId] = true;
    else delete state.bookmarkedCards[cardId];
    saveState();
    return next;
  },

  getCardSchedule(cardId) {
    return state.cardSchedule[cardId] || null;
  },
  rateCard(cardId, rating) {
    // rating: "again" (heute/sofort), "unsure" (+1 Tag), "mastered" (+5 Tage)
    const now = Date.now();
    const dayMs = 24 * 60 * 60 * 1000;
    const prevLevel = state.cardSchedule[cardId]?.level || 0;
    let nextReview = now;
    let level = 0;

    if (rating === "again") {
      nextReview = now;
      level = 0;
    } else if (rating === "unsure") {
      nextReview = now + 1 * dayMs;
      level = Math.max(1, prevLevel);
    } else if (rating === "mastered") {
      const days = prevLevel >= 2 ? 14 : 5;
      nextReview = now + days * dayMs;
      level = prevLevel + 1;
    }

    state.cardSchedule[cardId] = { nextReview, level };
    saveState();
  },
  isCardDue(cardId) {
    const sched = state.cardSchedule[cardId];
    if (!sched) return true;
    return Date.now() >= sched.nextReview;
  },

  resetAllProgress() {
    const theme = state.theme;
    state = { ...structuredClone(DEFAULT_STATE), theme };
    saveState();
  },
};

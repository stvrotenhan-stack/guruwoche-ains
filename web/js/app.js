/**
 * GuRu-Woche Interaktiv — SPA Core Engine
 * Lädt Wochen-JSONs aus `data/weeks/`, steuert Wochen-Briefing, interaktive
 * Deep-Dives (Fallsimulationen, 3D Dogma-Flips, Praxis-Tools, Perspektiven),
 * Kitteltaschen-Lernkarten (Spaced Repetition), Archiv-Suche & Druck-Handout.
 */

import { icon } from "./icons.js";
import { Store } from "./storage.js";

const AppState = {
  index: null,
  weeksCache: {}, // { [weekId]: WeekEdition }
  activeWeekId: null,
  view: "week", // "week" | "topic" | "flashcards" | "archive"
  activeTopicId: null,
  specialtyFilter: "Alle",
  // Transient UI states
  flippedDogmas: {}, // { [key]: boolean }
  selectorChoices: {}, // { [topicId]: optionId }
  deckFilter: "due", // "due" | "bookmarked" | "all"
  deckIndex: 0,
  deckFlipped: false,
  archiveQuery: "",
};

function escapeHtml(str = "") {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

// ============================================================================
// Data Loading
// ============================================================================
async function loadIndex() {
  if (window.__GURU_EMBEDDED__) {
    AppState.index = window.__GURU_EMBEDDED__.index;
    AppState.weeksCache = { ...window.__GURU_EMBEDDED__.weeks };
    AppState.activeWeekId = AppState.index.latest_week_id || AppState.index.weeks[0]?.week_id;
    return;
  }
  const resp = await fetch("data/weeks/index.json", { cache: "no-cache" });
  if (!resp.ok) throw new Error(`Index konnte nicht geladen werden (${resp.status})`);
  AppState.index = await resp.json();
  AppState.activeWeekId = AppState.index.latest_week_id || AppState.index.weeks[0]?.week_id;
}

async function loadWeek(weekId) {
  if (AppState.weeksCache[weekId]) return AppState.weeksCache[weekId];
  const entry = AppState.index.weeks.find((w) => w.week_id === weekId);
  const file = entry ? entry.file : `${weekId}.json`;
  const resp = await fetch(`data/weeks/${file}`, { cache: "no-cache" });
  if (!resp.ok) throw new Error(`Woche ${weekId} konnte nicht geladen werden`);
  const data = await resp.json();
  AppState.weeksCache[weekId] = data;
  return data;
}

async function ensureAllWeeksLoaded() {
  await Promise.all(AppState.index.weeks.map((w) => loadWeek(w.week_id)));
}

function getAllFlashcards() {
  const cards = [];
  for (const wMeta of AppState.index.weeks) {
    const w = AppState.weeksCache[wMeta.week_id];
    if (!w) continue;
    for (const topic of w.topics) {
      for (const fc of topic.flashcards || []) {
        cards.push({
          ...fc,
          week_id: w.week_id,
          week_title: w.title,
          topic_id: topic.id,
          topic_title: topic.title,
        });
      }
    }
  }
  return cards;
}

// ============================================================================
// Theme & Chrome Updates
// ============================================================================
function applyTheme() {
  const theme = Store.getTheme();
  document.documentElement.setAttribute("data-theme", theme);
  const iconEl = document.getElementById("theme-icon");
  const labelEl = document.getElementById("theme-label");
  if (iconEl) iconEl.innerHTML = icon(theme === "dark" ? "sun" : "moon", "ico ico-sm");
  if (labelEl) labelEl.textContent = theme === "dark" ? "Tagdienst" : "Nachtdienst";
}

function updateTopNav() {
  document.querySelectorAll(".nav-pill[data-nav]").forEach((btn) => {
    const target = btn.getAttribute("data-nav");
    const isActive =
      target === AppState.view || (AppState.view === "topic" && target === "week");
    btn.classList.toggle("active", isActive);
  });

  // Update due flashcards counter badge
  const allCards = getAllFlashcards();
  const dueCount = allCards.filter((c) => Store.isCardDue(c.id)).length;
  const badge = document.getElementById("nav-due-badge");
  if (badge) {
    badge.textContent = String(dueCount);
    badge.classList.toggle("hidden", dueCount === 0);
  }
}

function initStaticNavIcons() {
  document.querySelectorAll(".nav-icon[data-icon]").forEach((el) => {
    el.innerHTML = icon(el.getAttribute("data-icon"), "ico ico-sm");
  });
}

// ============================================================================
// Status Ampel Helper
// ============================================================================
function renderStatusBadge(source) {
  return `
    <span class="badge badge-${escapeHtml(source.status)}" title="${escapeHtml(source.audit_note)}">
      <span class="badge-dot"></span>
      ${escapeHtml(source.status_label)}
    </span>
  `;
}

// ============================================================================
// View 1: Wochen-Briefing (Active or Archived Week Overview)
// ============================================================================
function renderWeekView(week) {
  const isLatest = week.week_id === AppState.index.latest_week_id;
  const deepDives = week.topics.filter((t) => t.kind === "deep_dive");
  const tickers = week.topics.filter((t) => t.kind === "ticker");

  const doneCount = week.topics.filter((t) => Store.isTopicCompleted(t.id)).length;
  const totalCount = week.topics.length;
  const pct = totalCount ? Math.round((doneCount / totalCount) * 100) : 0;
  const totalMins = week.topics.reduce((sum, t) => sum + (t.estimated_minutes || 2), 0);

  // SVG Ring math (r = 35, circumference = 219.9)
  const circumference = 219.91;
  const dashOffset = circumference - (pct / 100) * circumference;

  // Next incomplete deep dive for Quick-Start CTA
  const nextOpenTopic =
    deepDives.find((t) => !Store.isTopicCompleted(t.id)) ||
    week.topics.find((t) => !Store.isTopicCompleted(t.id)) ||
    week.topics[0];

  // Collect specialties
  const allSpecialties = ["Alle", ...new Set(week.topics.flatMap((t) => t.specialties))];
  if (!allSpecialties.includes(AppState.specialtyFilter)) {
    AppState.specialtyFilter = "Alle";
  }

  const filterFn = (t) =>
    AppState.specialtyFilter === "Alle" || t.specialties.includes(AppState.specialtyFilter);

  const visibleDeepDives = deepDives.filter(filterFn);
  const visibleTickers = tickers.filter(filterFn);
  const currentRole = Store.getRoleFocus();

  populatePrintHandout(week);

  return `
    <section class="hero-card">
      <div>
        <div class="hero-eyebrow">
          <span class="week-pill ${isLatest ? "" : "is-archive"}">
            ${isLatest ? "Aktuelle Ausgabe" : "Archiv-Ausgabe"}
          </span>
          <span class="hero-meta-item">${icon("clock", "ico ico-sm")} ca. ${totalMins} Min. aktiv</span>
          <span class="hero-meta-item">${icon("sparkles", "ico ico-sm")} ${deepDives.length} Deep-Dives &middot; ${tickers.length} Ticker</span>
        </div>
        <h1 class="hero-title">${escapeHtml(week.title)}</h1>
        <p class="hero-brief">${escapeHtml(week.executive_brief)}</p>
        <div class="hero-actions">
          ${
            nextOpenTopic
              ? `<button class="btn btn-primary" data-open-topic="${escapeHtml(nextOpenTopic.id)}">
                  ${icon("zap", "ico ico-sm")}
                  <span>${doneCount === 0 ? "5-Minuten-Briefing starten" : doneCount === totalCount ? "Erneut ansehen" : "Nächstes Thema starten"}</span>
                </button>`
              : ""
          }
          <button class="btn btn-secondary" id="btn-print-handout">
            ${icon("printer", "ico ico-sm")}
            <span>Dienstzimmer-Handout (PDF)</span>
          </button>
          <a class="btn btn-ghost" href="${escapeHtml(week.guruwoche_url)}" target="_blank" rel="noopener noreferrer">
            ${icon("externalLink", "ico ico-sm")}
            <span>Original-Blogpost</span>
          </a>
        </div>
      </div>

      <div class="progress-widget" aria-label="Lernfortschritt dieser Woche">
        <div class="progress-ring-wrap">
          <svg viewBox="0 0 84 84">
            <circle class="ring-track" cx="42" cy="42" r="35"></circle>
            <circle class="ring-fill" cx="42" cy="42" r="35"
              stroke-dasharray="${circumference}"
              stroke-dashoffset="${dashOffset}"></circle>
          </svg>
          <div class="ring-label">
            <strong>${doneCount}/${totalCount}</strong>
            <span>${pct} %</span>
          </div>
        </div>
        <div class="progress-caption">
          ${pct === 100 ? "Woche komplett!" : "Aktiv erarbeitet"}
        </div>
      </div>
    </section>

    <section class="controls-bar">
      <div class="controls-top-row">
        <div class="filter-pills" role="group" aria-label="Fachbereich filtern">
          ${allSpecialties
            .map(
              (sp) => `
            <button class="filter-chip ${AppState.specialtyFilter === sp ? "active" : ""}" data-filter-spec="${escapeHtml(sp)}">
              ${escapeHtml(sp)}
            </button>
          `
            )
            .join("")}
        </div>

        <div class="role-switch" role="group" aria-label="Perspektiv-Fokus">
          <button class="role-btn ${currentRole === "all" ? "active" : ""}" data-set-role="all">Gesamt</button>
          <button class="role-btn ${currentRole === "physician" ? "active" : ""}" data-set-role="physician">Ärztlich</button>
          <button class="role-btn ${currentRole === "nursing" ? "active" : ""}" data-set-role="nursing">Pflege &amp; Team</button>
        </div>
      </div>
    </section>

    ${
      visibleDeepDives.length
        ? `
      <div class="section-heading">
        <h2>Interaktive Deep-Dives</h2>
        <span>${visibleDeepDives.length} klinische Schwerpunkte</span>
      </div>
      <div class="topic-grid">
        ${visibleDeepDives.map((t) => renderTopicCard(t)).join("")}
      </div>
    `
        : ""
    }

    ${
      visibleTickers.length
        ? `
      <div class="section-heading">
        <h2>Praxis-Ticker, Sonderformate &amp; Hinweise</h2>
        <span>Kompakt eingeordnet (Umfragen, Webinare, eingeschränkte Links)</span>
      </div>
      <div class="ticker-grid">
        ${visibleTickers.map((t) => renderTickerCard(t)).join("")}
      </div>
    `
        : ""
    }

    ${
      !visibleDeepDives.length && !visibleTickers.length
        ? `<div class="empty-state"><h3>Keine Themen in diesem Filter</h3><p>Wähle einen anderen Fachbereich oder klicke auf „Alle“.</p></div>`
        : ""
    }
  `;
}

function renderTopicCard(topic) {
  const isDone = Store.isTopicCompleted(topic.id);
  const caseAnswered = Store.getCaseAnswer(topic.id);
  const feats = [];
  if (topic.clinical_case) {
    feats.push(
      `<span class="feat-pill">${icon("stethoscope", "ico ico-sm")} ${caseAnswered ? "Fall gelöst" : "Mini-Fall"}</span>`
    );
  }
  if (topic.dogma_flips?.length) {
    feats.push(`<span class="feat-pill">${icon("refresh", "ico ico-sm")} ${topic.dogma_flips.length} Dogma-Flip</span>`);
  }
  if (topic.interactive_tool) {
    feats.push(`<span class="feat-pill">${icon("sliders", "ico ico-sm")} Praxis-Tool</span>`);
  }

  return `
    <article class="topic-card ${isDone ? "is-done" : ""}" data-open-topic="${escapeHtml(topic.id)}" tabindex="0" role="button">
      <div class="topic-card-top">
        ${renderStatusBadge(topic.source)}
        ${isDone ? `<span class="done-pill">${icon("checkCircle", "ico ico-sm")} Erledigt</span>` : `<span class="hero-meta-item">${icon("clock", "ico ico-sm")} ${topic.estimated_minutes} Min.</span>`}
      </div>
      <h3>${escapeHtml(topic.title)}</h3>
      <p class="topic-card-sub">${escapeHtml(topic.subtitle)}</p>
      <div class="topic-features">
        ${feats.join("")}
        ${topic.specialties.slice(0, 2).map((s) => `<span class="badge badge-tag">${escapeHtml(s)}</span>`).join("")}
      </div>
      <div class="topic-card-footer">
        <span>${escapeHtml(topic.source.journal_or_platform)}</span>
        <span class="open-cta">Erleben ${icon("arrowRight", "ico ico-sm")}</span>
      </div>
    </article>
  `;
}

function renderTickerCard(topic) {
  const isDone = Store.isTopicCompleted(topic.id);
  return `
    <article class="ticker-card" data-open-topic="${escapeHtml(topic.id)}" tabindex="0" role="button">
      <div class="topic-card-top">
        ${renderStatusBadge(topic.source)}
        ${isDone ? `<span class="done-pill">${icon("checkCircle", "ico ico-sm")} Gelesen</span>` : ""}
      </div>
      <h4>${escapeHtml(topic.title)}</h4>
      <p>${escapeHtml(topic.subtitle)}</p>
      <div class="topic-card-footer">
        <span>${escapeHtml(topic.source.journal_or_platform)}</span>
        <span class="open-cta">Details ${icon("arrowRight", "ico ico-sm")}</span>
      </div>
    </article>
  `;
}

// ============================================================================
// View 2: Fokussierte Interaktive Themen-Ansicht
// ============================================================================
function renderTopicDetailView(week, topic) {
  const idx = week.topics.findIndex((t) => t.id === topic.id);
  const prevTopic = idx > 0 ? week.topics[idx - 1] : null;
  const nextTopic = idx < week.topics.length - 1 ? week.topics[idx + 1] : null;
  const isDone = Store.isTopicCompleted(topic.id);
  const roleFocus = Store.getRoleFocus();

  return `
    <div class="detail-container">
      <div class="detail-nav-top">
        <button class="btn btn-ghost btn-sm" data-nav="week">
          ${icon("arrowLeft", "ico ico-sm")}
          <span>Zurück zur ${escapeHtml(week.title)}</span>
        </button>

        <button class="btn btn-sm ${isDone ? "btn-success" : "btn-secondary"}" data-toggle-done="${escapeHtml(topic.id)}">
          ${icon(isDone ? "checkCircle" : "check", "ico ico-sm")}
          <span>${isDone ? "Als durchgearbeitet markiert" : "Als durchgearbeitet markieren"}</span>
        </button>
      </div>

      <!-- Topic Header & Transparent Source Audit -->
      <header class="detail-header">
        <div class="detail-badges">
          ${renderStatusBadge(topic.source)}
          ${topic.specialties.map((s) => `<span class="badge badge-tag">${escapeHtml(s)}</span>`).join("")}
          <span class="badge badge-tag">${icon("clock", "ico ico-sm")} ca. ${topic.estimated_minutes} Min.</span>
        </div>
        <h1>${escapeHtml(topic.title)}</h1>
        <p class="detail-subtitle">${escapeHtml(topic.subtitle)}</p>

        <div class="why-box">
          <strong>Warum diese Woche im Fokus?</strong>
          ${escapeHtml(topic.why_curated)}
        </div>

        <div class="source-audit-bar">
          <div class="source-audit-top">
            <div>
              <strong>${escapeHtml(topic.source.source_type)}</strong> &middot;
              ${topic.source.authors ? `${escapeHtml(topic.source.authors)} &middot; ` : ""}
              <em>${escapeHtml(topic.source.journal_or_platform)}</em>
              ${topic.source.published_date ? ` (${escapeHtml(topic.source.published_date)})` : ""}
              ${topic.source.doi ? ` &middot; DOI: <code>${escapeHtml(topic.source.doi)}</code>` : ""}
            </div>
            <div style="display:flex; gap:8px; flex-wrap:wrap;">
              <a class="btn btn-secondary btn-sm" href="${escapeHtml(topic.source.url)}" target="_blank" rel="noopener noreferrer">
                ${icon("externalLink", "ico ico-sm")} Originalquelle
              </a>
              ${
                topic.source.secondary_url
                  ? `<a class="btn btn-ghost btn-sm" href="${escapeHtml(topic.source.secondary_url)}" target="_blank" rel="noopener noreferrer">
                      ${icon("externalLink", "ico ico-sm")} PDF / Zusatzlink
                    </a>`
                  : ""
              }
            </div>
          </div>
          <p class="source-audit-note">
            ${icon("shield", "ico ico-sm")} <strong>Quellen-Audit:</strong> ${escapeHtml(topic.source.audit_note)}
          </p>
        </div>
      </header>

      <!-- Module 1: Mini-Fallsimulation -->
      ${topic.clinical_case ? renderClinicalCaseModule(topic) : ""}

      <!-- Module 2: Interaktive 3D Dogma-Flips -->
      ${topic.dogma_flips?.length ? renderDogmaFlipsModule(topic) : ""}

      <!-- Module 3: Interaktives Praxis-Tool -->
      ${topic.interactive_tool ? renderInteractiveToolModule(topic) : ""}

      <!-- Module 4: Evidenz-Zusammenfassung, Harte Zahlen & Red Flags -->
      <section class="module-card">
        <div class="module-header">
          <div class="module-title-wrap">
            <span class="module-icon">${icon("sparkles", "ico")}</span>
            <div>
              <h2>Klinische Zusammenfassung &amp; Kerndaten</h2>
              <p class="module-sub">Quellentreu aufbereitet für Notaufnahme &amp; Intensivstation</p>
            </div>
          </div>
        </div>
        <p class="summary-prose">${escapeHtml(topic.core_summary)}</p>

        ${
          topic.key_numbers?.length
            ? `
          <ul class="facts-list">
            ${topic.key_numbers
              .map(
                (num) => `
              <li>
                <span class="facts-bullet">&rsaquo;</span>
                <span>${escapeHtml(num)}</span>
              </li>
            `
              )
              .join("")}
          </ul>
        `
            : ""
        }

        ${
          topic.red_flags?.length
            ? `
          <div class="redflag-box">
            <h3>${icon("alertTriangle", "ico ico-sm")} Red Flags &amp; Kritische Fallen</h3>
            <ul>
              ${topic.red_flags.map((rf) => `<li>${escapeHtml(rf)}</li>`).join("")}
            </ul>
          </div>
        `
            : ""
        }
      </section>

      <!-- Module 5: Rollen-Perspektiven (Ärztlich vs. Pflege & Team) -->
      ${topic.perspectives ? renderPerspectivesModule(topic.perspectives, roleFocus) : ""}

      <!-- Module 6: Zugehörige Kitteltaschen-Lernkarten -->
      ${topic.flashcards?.length ? renderInlineFlashcardsModule(topic) : ""}

      <!-- Bottom Topic Pagination -->
      <div class="detail-footer-nav">
        <div>
          ${
            prevTopic
              ? `<button class="btn btn-secondary" data-open-topic="${escapeHtml(prevTopic.id)}">
                  ${icon("arrowLeft", "ico ico-sm")} Vorheriges Thema
                </button>`
              : `<button class="btn btn-ghost" data-nav="week">${icon("arrowLeft", "ico ico-sm")} Wochenübersicht</button>`
          }
        </div>
        <div style="display:flex; gap:10px; flex-wrap:wrap;">
          ${
            !isDone
              ? `<button class="btn btn-success" data-complete-and-next="${escapeHtml(topic.id)}" data-next-id="${escapeHtml(nextTopic?.id || "")}">
                  ${icon("checkCircle", "ico ico-sm")} ${nextTopic ? "Abhaken & weiter" : "Woche abschließen"}
                </button>`
              : nextTopic
                ? `<button class="btn btn-primary" data-open-topic="${escapeHtml(nextTopic.id)}">
                    Nächstes Thema ${icon("arrowRight", "ico ico-sm")}
                  </button>`
                : `<button class="btn btn-primary" data-nav="week">Zurück zur Übersicht</button>`
          }
        </div>
      </div>
    </div>
  `;
}

function renderClinicalCaseModule(topic) {
  const c = topic.clinical_case;
  const chosenId = Store.getCaseAnswer(topic.id);

  return `
    <section class="module-card">
      <div class="module-header">
        <div class="module-title-wrap">
          <span class="module-icon">${icon("stethoscope", "ico")}</span>
          <div>
            <h2>Mini-Fallsimulation: Was tust du jetzt?</h2>
            <p class="module-sub">Erst selbst entscheiden – dann mit der aktuellen Evidenz abgleichen</p>
          </div>
        </div>
        ${
          chosenId
            ? `<button class="btn btn-ghost btn-sm" data-reset-case="${escapeHtml(topic.id)}">
                ${icon("refresh", "ico ico-sm")} Neu versuchen
              </button>`
            : ""
        }
      </div>

      <span class="case-setting">${escapeHtml(c.setting)}</span>
      <p class="case-scenario">${escapeHtml(c.scenario)}</p>
      <p class="case-question">${escapeHtml(c.question)}</p>

      <div class="case-options">
        ${c.options
          .map((opt) => {
            let cls = "";
            if (chosenId) {
              if (opt.is_correct) cls = "opt-correct";
              else if (chosenId === opt.id) cls = "opt-wrong";
              else cls = "opt-dimmed";
            }
            const showFeedback = chosenId && (chosenId === opt.id || opt.is_correct);
            return `
              <button
                class="case-opt-btn ${cls}"
                data-answer-case="${escapeHtml(topic.id)}"
                data-option-id="${escapeHtml(opt.id)}"
                ${chosenId ? "disabled" : ""}
              >
                <div class="case-opt-head">
                  <span class="case-opt-letter">
                    ${
                      chosenId
                        ? opt.is_correct
                          ? icon("check", "ico ico-sm")
                          : chosenId === opt.id
                            ? icon("xCircle", "ico ico-sm")
                            : escapeHtml(opt.id)
                        : escapeHtml(opt.id)
                    }
                  </span>
                  <span>${escapeHtml(opt.label)}</span>
                </div>
                ${showFeedback ? `<div class="case-feedback">${escapeHtml(opt.feedback)}</div>` : ""}
              </button>
            `;
          })
          .join("")}
      </div>
    </section>
  `;
}

function renderDogmaFlipsModule(topic) {
  return `
    <section class="module-card">
      <div class="module-header">
        <div class="module-title-wrap">
          <span class="module-icon is-rose">${icon("refresh", "ico")}</span>
          <div>
            <h2>Dogma-Flip: Gewohnheit vs. Neue Evidenz</h2>
            <p class="module-sub">Karte antippen, um die neue Studienlage aufzudecken</p>
          </div>
        </div>
        <button class="btn btn-ghost btn-sm" data-flip-all-dogmas="${escapeHtml(topic.id)}">
          Alle umdrehen
        </button>
      </div>

      <div class="dogma-grid">
        ${topic.dogma_flips
          .map((df, i) => {
            const key = `${topic.id}-df-${i}`;
            const flipped = Boolean(AppState.flippedDogmas[key]);
            return `
              <div class="flip-scene" data-flip-dogma="${escapeHtml(key)}" tabindex="0" role="button" aria-pressed="${flipped}">
                <div class="flip-card ${flipped ? "is-flipped" : ""}">
                  <div class="flip-face flip-front">
                    <div>
                      <span class="flip-label">${icon("alertTriangle", "ico ico-sm")} Tradierte Praxis / Mythos</span>
                      <h3 class="flip-title" style="margin-top:8px;">${escapeHtml(df.title)}</h3>
                      <p class="flip-body" style="margin-top:6px;">„${escapeHtml(df.old_dogma)}“</p>
                    </div>
                    <span class="flip-hint">${icon("refresh", "ico ico-sm")} Tippen für neue Evidenz</span>
                  </div>

                  <div class="flip-face flip-back">
                    <div>
                      <span class="flip-label">${icon("checkCircle", "ico ico-sm")} Neue Evidenz</span>
                      <h3 class="flip-title" style="margin-top:8px;">${escapeHtml(df.title)}</h3>
                      <p class="flip-body" style="margin-top:6px;">${escapeHtml(df.new_evidence)}</p>
                    </div>
                    <p class="flip-detail">${escapeHtml(df.evidence_detail)}</p>
                  </div>
                </div>
              </div>
            `;
          })
          .join("")}
      </div>
    </section>
  `;
}

function renderInteractiveToolModule(topic) {
  const tool = topic.interactive_tool;
  let inner = "";

  if (tool.kind === "selector" && tool.selector_options?.length) {
    const selectedId = AppState.selectorChoices[topic.id] || tool.selector_options[0].id;
    const activeOpt =
      tool.selector_options.find((o) => o.id === selectedId) || tool.selector_options[0];

    inner = `
      <div class="selector-pills" role="tablist">
        ${tool.selector_options
          .map(
            (opt) => `
          <button
            class="selector-btn ${opt.id === activeOpt.id ? "active" : ""}"
            data-select-tool-opt="${escapeHtml(topic.id)}"
            data-opt-id="${escapeHtml(opt.id)}"
          >
            ${escapeHtml(opt.label)}
          </button>
        `
          )
          .join("")}
      </div>
      <div class="selector-result">
        <div class="selector-result-head">
          <div>
            <strong>${escapeHtml(activeOpt.label)}</strong>
            ${activeOpt.sublabel ? `<div style="font-size:0.8rem;color:var(--text-muted)">${escapeHtml(activeOpt.sublabel)}</div>` : ""}
          </div>
          <span class="selector-big-badge">${escapeHtml(activeOpt.badge)}</span>
        </div>
        <p style="margin:0;font-size:0.9rem;color:var(--text-secondary);">${escapeHtml(activeOpt.explanation)}</p>
        ${
          activeOpt.caution
            ? `<div class="selector-caution">${icon("alertTriangle", "ico ico-sm")}<span><strong>Praxis-Cave:</strong> ${escapeHtml(activeOpt.caution)}</span></div>`
            : ""
        }
      </div>
    `;
  } else if (tool.kind === "checklist" && tool.checklist_steps?.length) {
    const total = tool.checklist_steps.length;
    const done = tool.checklist_steps.filter((s) => Store.isChecklistStepDone(topic.id, s.id)).length;
    const pct = Math.round((done / total) * 100);

    inner = `
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;font-size:0.82rem;color:var(--text-muted);">
        <span><strong>${done} von ${total}</strong> Schritten abgehakt</span>
        ${done > 0 ? `<button class="btn btn-ghost btn-sm" data-reset-checklist="${escapeHtml(topic.id)}">Zurücksetzen</button>` : ""}
      </div>
      <div class="checklist-progress"><div class="checklist-progress-bar" style="width:${pct}%"></div></div>
      <div class="checklist-items">
        ${tool.checklist_steps
          .map((st) => {
            const checked = Store.isChecklistStepDone(topic.id, st.id);
            return `
              <button class="check-item ${checked ? "is-checked" : ""}" data-toggle-check="${escapeHtml(topic.id)}" data-step-id="${escapeHtml(st.id)}">
                <span class="check-box">${icon("check", "ico ico-sm")}</span>
                <div class="check-content">
                  <strong>
                    ${escapeHtml(st.title)}
                    ${st.critical ? `<span class="crit-tag">Kritisch</span>` : ""}
                  </strong>
                  <p>${escapeHtml(st.detail)}</p>
                </div>
              </button>
            `;
          })
          .join("")}
      </div>
    `;
  } else if (tool.kind === "dosing_cards" && tool.dosing_cards?.length) {
    inner = `
      <div class="dosing-grid">
        ${tool.dosing_cards
          .map(
            (card) => `
          <div class="dosing-card">
            <h4>${escapeHtml(card.name)}</h4>
            <span class="dose-pill">${escapeHtml(card.dose)}</span>
            <p><strong>Indikation:</strong> ${escapeHtml(card.indication)}</p>
            <p>${escapeHtml(card.mechanism_or_note)}</p>
            ${card.cave ? `<div class="dosing-cave">Cave: ${escapeHtml(card.cave)}</div>` : ""}
          </div>
        `
          )
          .join("")}
      </div>
    `;
  }

  return `
    <section class="module-card">
      <div class="module-header">
        <div class="module-title-wrap">
          <span class="module-icon is-green">${icon("sliders", "ico")}</span>
          <div>
            <h2>${escapeHtml(tool.title)}</h2>
            <p class="module-sub">${escapeHtml(tool.subtitle)}</p>
          </div>
        </div>
      </div>
      ${inner}
    </section>
  `;
}

function renderPerspectivesModule(perspectives, roleFocus) {
  return `
    <section class="module-card">
      <div class="module-header">
        <div class="module-title-wrap">
          <span class="module-icon">${icon("users", "ico")}</span>
          <div>
            <h2>Konkrete Umsetzung im Team</h2>
            <p class="module-sub">Aufgeteilt nach ärztlicher Entscheidung und pflegerischer/organisatorischer Vorbereitung</p>
          </div>
        </div>
      </div>

      <div class="perspectives-grid">
        ${
          roleFocus !== "nursing"
            ? `
          <div class="persp-col ${roleFocus === "physician" ? "is-highlighted" : ""}">
            <h3>${icon("stethoscope", "ico ico-sm")} Ärztliche Entscheidung</h3>
            <ul>
              ${perspectives.physician.map((p) => `<li>${escapeHtml(p)}</li>`).join("")}
            </ul>
          </div>
        `
            : ""
        }
        ${
          roleFocus !== "physician"
            ? `
          <div class="persp-col ${roleFocus === "nursing" ? "is-highlighted" : ""}">
            <h3>${icon("shield", "ico ico-sm")} Pflege &amp; Team-Vorbereitung</h3>
            <ul>
              ${perspectives.nursing.map((p) => `<li>${escapeHtml(p)}</li>`).join("")}
            </ul>
          </div>
        `
            : ""
        }
      </div>
    </section>
  `;
}

function renderInlineFlashcardsModule(topic) {
  return `
    <section class="module-card">
      <div class="module-header">
        <div class="module-title-wrap">
          <span class="module-icon">${icon("layers", "ico")}</span>
          <div>
            <h2>Kitteltaschen-Lernkarten zu diesem Thema</h2>
            <p class="module-sub">Merke dir wichtige Karten für die gezielte Wiederholung vor der nächsten Schicht</p>
          </div>
        </div>
        <button class="btn btn-ghost btn-sm" data-nav="flashcards">Zum Lernkarten-Modus &rarr;</button>
      </div>

      <div class="inline-fc-list">
        ${topic.flashcards
          .map((fc) => {
            const saved = Store.isCardBookmarked(fc.id);
            return `
              <div class="inline-fc-item">
                <div>
                  <span class="badge badge-tag" style="margin-bottom:6px;">${escapeHtml(fc.tag)}</span>
                  <strong>${escapeHtml(fc.front)}</strong>
                  <p>${escapeHtml(fc.back)}</p>
                </div>
                <button class="btn btn-sm ${saved ? "btn-primary" : "btn-secondary"}" data-toggle-bookmark="${escapeHtml(fc.id)}" title="Im Kitteltaschen-Stapel merken">
                  ${icon(saved ? "bookmarkFilled" : "bookmark", "ico ico-sm")}
                  <span>${saved ? "Gemerkt" : "Merken"}</span>
                </button>
              </div>
            `;
          })
          .join("")}
      </div>
    </section>
  `;
}

// ============================================================================
// View 3: Kitteltaschen-Stapel (Spaced Repetition Flashcards)
// ============================================================================
function renderFlashcardsView() {
  const allCards = getAllFlashcards();
  const dueCards = allCards.filter((c) => Store.isCardDue(c.id));
  const bookmarkedCards = allCards.filter((c) => Store.isCardBookmarked(c.id));

  let activeDeck = allCards;
  if (AppState.deckFilter === "due") activeDeck = dueCards;
  else if (AppState.deckFilter === "bookmarked") activeDeck = bookmarkedCards;

  if (AppState.deckIndex >= activeDeck.length) AppState.deckIndex = 0;
  const card = activeDeck[AppState.deckIndex] || null;

  return `
    <div class="deck-shell">
      <div class="deck-header">
        <div>
          <h1>Kitteltaschen-Stapel</h1>
          <p>Kurze Spaced-Repetition-Wiederholung über alle GuRu-Wochen – lokal in deinem Browser gespeichert.</p>
        </div>
      </div>

      <div class="deck-tabs">
        <button class="filter-chip ${AppState.deckFilter === "due" ? "active" : ""}" data-deck-filter="due">
          Fällig (${dueCards.length})
        </button>
        <button class="filter-chip ${AppState.deckFilter === "bookmarked" ? "active" : ""}" data-deck-filter="bookmarked">
          Gemerkt (${bookmarkedCards.length})
        </button>
        <button class="filter-chip ${AppState.deckFilter === "all" ? "active" : ""}" data-deck-filter="all">
          Alle Karten (${allCards.length})
        </button>
      </div>

      ${
        !card
          ? `
        <div class="empty-state">
          ${icon("checkCircle", "ico")}
          <h3>${AppState.deckFilter === "due" ? "Alle fälligen Karten sitzen!" : "Noch keine Karten in dieser Auswahl"}</h3>
          <p>
            ${
              AppState.deckFilter === "due"
                ? "Stark! Du bist für die nächste Schicht auf dem neuesten Stand. Du kannst jederzeit auf „Alle Karten“ wechseln."
                : "Öffne ein Thema und klicke bei einer Lernkarte auf „Merken“, um sie hier abzulegen."
            }
          </p>
          <div style="margin-top:16px;">
            <button class="btn btn-primary" data-deck-filter="all">Alle ${allCards.length} Karten anzeigen</button>
          </div>
        </div>
      `
          : `
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;font-size:0.84rem;color:var(--text-muted);">
          <span>Karte <strong>${AppState.deckIndex + 1}</strong> von <strong>${activeDeck.length}</strong> &middot; ${escapeHtml(card.week_title)}</span>
          <button class="btn btn-ghost btn-sm" data-jump-week="${escapeHtml(card.week_id)}" data-jump-topic="${escapeHtml(card.topic_id)}">
            Zum Thema &rarr;
          </button>
        </div>

        <div class="study-card-scene" id="study-card-flip" tabindex="0" role="button">
          <div class="study-card ${AppState.deckFlipped ? "is-flipped" : ""}">
            <div class="study-face study-front">
              <div class="study-face-top">
                <span class="badge badge-tag">${escapeHtml(card.tag)}</span>
                <button class="btn btn-ghost btn-sm" data-toggle-bookmark="${escapeHtml(card.id)}" data-stop-prop="true">
                  ${icon(Store.isCardBookmarked(card.id) ? "bookmarkFilled" : "bookmark", "ico ico-sm")}
                  <span>${Store.isCardBookmarked(card.id) ? "Gemerkt" : "Merken"}</span>
                </button>
              </div>
              <div class="study-q">${escapeHtml(card.front)}</div>
              <div class="flip-hint">${icon("refresh", "ico ico-sm")} Karte antippen zum Aufdecken</div>
            </div>

            <div class="study-face study-back">
              <div class="study-face-top">
                <span class="badge badge-fulltext">Antwort &amp; Evidenz</span>
                <span class="badge badge-tag">${escapeHtml(card.tag)}</span>
              </div>
              <div class="study-a">${escapeHtml(card.back)}</div>
              <div class="flip-hint">Wie sicher sitzt das Wissen? Unten bewerten</div>
            </div>
          </div>
        </div>

        ${
          AppState.deckFlipped
            ? `
          <div class="study-controls">
            <button class="rate-btn rate-again" data-rate-card="${escapeHtml(card.id)}" data-rating="again">
              Nochmal (heute)
            </button>
            <button class="rate-btn rate-unsure" data-rate-card="${escapeHtml(card.id)}" data-rating="unsure">
              Unsicher (+1 Tag)
            </button>
            <button class="rate-btn rate-mastered" data-rate-card="${escapeHtml(card.id)}" data-rating="mastered">
              Sitzt! (+5 Tage)
            </button>
          </div>
        `
            : `
          <div class="study-controls">
            <button class="btn btn-primary" id="btn-reveal-card" style="min-width:220px;">
              ${icon("refresh", "ico ico-sm")} Antwort aufdecken
            </button>
          </div>
        `
        }
      `
      }
    </div>
  `;
}

// ============================================================================
// View 4: Wochen-Archiv & Globale Volltext-Suche
// ============================================================================
function renderArchiveView() {
  const q = AppState.archiveQuery.trim().toLowerCase();
  const matches = [];

  if (q.length >= 2) {
    for (const wMeta of AppState.index.weeks) {
      const w = AppState.weeksCache[wMeta.week_id];
      if (!w) continue;
      for (const t of w.topics) {
        const haystack = [
          t.title,
          t.subtitle,
          t.why_curated,
          t.core_summary,
          t.source.authors,
          t.source.journal_or_platform,
          ...(t.specialties || []),
          ...(t.key_numbers || []),
          ...(t.red_flags || []),
          ...(t.dogma_flips || []).flatMap((d) => [d.title, d.old_dogma, d.new_evidence]),
        ]
          .join(" ")
          .toLowerCase();

        if (haystack.includes(q)) {
          matches.push({ week: w, topic: t });
        }
      }
    }
  }

  return `
    <div style="margin-bottom:20px;">
      <h1 style="margin:0 0 6px;font-size:1.55rem;">Wochen-Archiv &amp; Globale Suche</h1>
      <p style="margin:0;color:var(--text-secondary);font-size:0.92rem;">
        Durchsuche alle bisherigen GuRu-Wochen nach Medikamenten, Leitlinien, Scores oder Symptomen – oder öffne eine frühere Ausgabe komplett zum Nacharbeiten.
      </p>
    </div>

    <div class="search-box-wrap">
      ${icon("search", "ico")}
      <input
        id="archive-search-input"
        class="search-input"
        type="search"
        placeholder="Suche über alle Wochen (z. B. Noradrenalin, Tracheostoma, HWS, DSED, PREOXI, OR 1,01)..."
        value="${escapeHtml(AppState.archiveQuery)}"
      />
    </div>

    ${
      q.length >= 2
        ? `
      <div class="section-heading">
        <h2>Suchergebnisse für „${escapeHtml(AppState.archiveQuery)}“</h2>
        <span>${matches.length} Treffer gefunden</span>
      </div>
      ${
        matches.length
          ? `
        <div class="topic-grid" style="margin-bottom:32px;">
          ${matches
            .map(
              ({ week, topic }) => `
            <article class="topic-card" data-jump-week="${escapeHtml(week.week_id)}" data-jump-topic="${escapeHtml(topic.id)}" tabindex="0" role="button">
              <div class="topic-card-top">
                <span class="week-pill">${escapeHtml(week.display_date)}</span>
                ${renderStatusBadge(topic.source)}
              </div>
              <h3>${escapeHtml(topic.title)}</h3>
              <p class="topic-card-sub">${escapeHtml(topic.subtitle)}</p>
              <div class="topic-card-footer">
                <span>${escapeHtml(topic.source.journal_or_platform)}</span>
                <span class="open-cta">Öffnen ${icon("arrowRight", "ico ico-sm")}</span>
              </div>
            </article>
          `
            )
            .join("")}
        </div>
      `
          : `<div class="empty-state" style="margin-bottom:32px;"><h3>Keine Treffer</h3><p>Versuche einen kürzeren Begriff wie „MAP“, „IO“, „Taser“ oder „DOPES“.</p></div>`
      }
    `
        : ""
    }

    <div class="section-heading">
      <h2>Alle Ausgaben im Archiv</h2>
      <span>${AppState.index.weeks.length} gespeicherte GuRu-Wochen</span>
    </div>

    <div class="archive-grid">
      ${AppState.index.weeks
        .map((wMeta) => {
          const isLatest = wMeta.week_id === AppState.index.latest_week_id;
          const isSelected = wMeta.week_id === AppState.activeWeekId;
          const wData = AppState.weeksCache[wMeta.week_id];
          const total = wData ? wData.topics.length : wMeta.deep_dive_count + wMeta.ticker_count;
          const done = wData ? wData.topics.filter((t) => Store.isTopicCompleted(t.id)).length : 0;
          const pct = total ? Math.round((done / total) * 100) : 0;

          return `
            <article class="archive-card" data-select-week="${escapeHtml(wMeta.week_id)}" tabindex="0" role="button">
              <div class="topic-card-top">
                <span class="week-pill ${isLatest ? "" : "is-archive"}">${isLatest ? "Aktuell" : "Archiv"}</span>
                <span class="hero-meta-item">${icon("clock", "ico ico-sm")} ${wMeta.total_minutes} Min.</span>
              </div>
              <h3>${escapeHtml(wMeta.title)}</h3>
              <p>${escapeHtml(wMeta.executive_brief)}</p>
              <div style="margin-top:auto;display:flex;flex-direction:column;gap:6px;padding-top:8px;">
                <div style="display:flex;justify-content:space-between;font-size:0.78rem;color:var(--text-muted);">
                  <span>Fortschritt: ${done}/${total} Themen</span>
                  <strong>${pct} %</strong>
                </div>
                <div class="mini-bar"><div style="width:${pct}%"></div></div>
              </div>
              <div class="topic-card-footer">
                <span>${wMeta.deep_dive_count} Deep-Dives &middot; ${wMeta.ticker_count} Ticker</span>
                <span class="open-cta">${isSelected ? "Aktiv" : "Ausgabe öffnen"} ${icon("arrowRight", "ico ico-sm")}</span>
              </div>
            </article>
          `;
        })
        .join("")}
    </div>

    <div style="margin-top:36px;padding-top:18px;border-top:1px solid var(--border);display:flex;justify-content:flex-end;">
      <button class="btn btn-ghost btn-sm" id="btn-reset-progress">
        ${icon("refresh", "ico ico-sm")} Eigenen Lernfortschritt zurücksetzen
      </button>
    </div>
  `;
}

// ============================================================================
// Print-Ready 1-Click A4 Handout Renderer
// ============================================================================
function populatePrintHandout(week) {
  const el = document.getElementById("print-handout");
  if (!el) return;

  el.innerHTML = `
    <div class="print-header">
      <h1>${escapeHtml(week.title)} — Klinisches Dienstzimmer-Handout</h1>
      <p>${escapeHtml(week.display_date)} &middot; Quelle: ${escapeHtml(week.guruwoche_url)}</p>
      <p style="margin-top:5px;"><strong>Wochen-Überblick:</strong> ${escapeHtml(week.executive_brief)}</p>
    </div>
    ${week.topics
      .map(
        (t) => `
      <div class="print-topic">
        <h2>${t.order}. ${escapeHtml(t.title)}</h2>
        <div class="print-meta">
          ${escapeHtml(t.source.status_label)} &middot; ${escapeHtml(t.source.journal_or_platform)} &middot; ${escapeHtml(t.source.url)}
        </div>
        <p style="margin:0 0 4px;">${escapeHtml(t.core_summary)}</p>
        ${
          t.key_numbers?.length
            ? `<ul>${t.key_numbers.map((k) => `<li>${escapeHtml(k)}</li>`).join("")}</ul>`
            : ""
        }
        ${
          t.dogma_flips?.length
            ? t.dogma_flips
                .map(
                  (d) => `
                <div class="print-dogma">
                  <strong>Dogma-Shift (${escapeHtml(d.title)}):</strong>
                  Alt: ${escapeHtml(d.old_dogma)} &rarr; <strong>Neu:</strong> ${escapeHtml(d.new_evidence)}
                </div>
              `
                )
                .join("")
            : ""
        }
        ${
          t.red_flags?.length
            ? `<div class="print-rf"><strong>Red Flags:</strong> ${t.red_flags.map((r) => escapeHtml(r)).join(" | ")}</div>`
            : ""
        }
      </div>
    `
      )
      .join("")}
  `;
}

// ============================================================================
// Central Render & Event Wiring
// ============================================================================
async function render() {
  const main = document.getElementById("main-content");
  try {
    const activeWeek = await loadWeek(AppState.activeWeekId);

    if (AppState.view === "week") {
      main.innerHTML = renderWeekView(activeWeek);
    } else if (AppState.view === "topic") {
      const topic =
        activeWeek.topics.find((t) => t.id === AppState.activeTopicId) || activeWeek.topics[0];
      AppState.activeTopicId = topic.id;
      main.innerHTML = renderTopicDetailView(activeWeek, topic);
    } else if (AppState.view === "flashcards") {
      await ensureAllWeeksLoaded();
      main.innerHTML = renderFlashcardsView();
    } else if (AppState.view === "archive") {
      await ensureAllWeeksLoaded();
      main.innerHTML = renderArchiveView();
      const searchEl = document.getElementById("archive-search-input");
      if (searchEl && AppState.archiveQuery) {
        searchEl.focus();
        searchEl.setSelectionRange(searchEl.value.length, searchEl.value.length);
      }
    }

    updateTopNav();
  } catch (err) {
    main.innerHTML = `
      <div class="empty-state">
        <h3>Fehler beim Laden der Daten</h3>
        <p>${escapeHtml(err.message)}</p>
        <p style="font-size:0.82rem;margin-top:8px;">
          Tipp: Starte die App bitte über <code>start_webapp.bat</code> (lokaler Webserver), nicht direkt per Doppelklick auf <code>index.html</code>.
        </p>
      </div>
    `;
  }
}

function attachGlobalListeners() {
  // Theme Toggle
  document.getElementById("theme-toggle")?.addEventListener("click", () => {
    Store.setTheme(Store.getTheme() === "dark" ? "light" : "dark");
    applyTheme();
  });

  // Delegated click handler for entire app
  document.addEventListener("click", async (e) => {
    const target = e.target;

    // Bookmark click inside study card shouldn't flip the card
    const bmBtn = target.closest("[data-toggle-bookmark]");
    if (bmBtn) {
      e.stopPropagation();
      Store.toggleCardBookmark(bmBtn.getAttribute("data-toggle-bookmark"));
      render();
      return;
    }

    // Navigation buttons
    const navBtn = target.closest("[data-nav]");
    if (navBtn) {
      AppState.view = navBtn.getAttribute("data-nav");
      AppState.activeTopicId = null;
      window.scrollTo({ top: 0, behavior: "smooth" });
      render();
      return;
    }

    // Print Handout
    if (target.closest("#btn-print-handout")) {
      window.print();
      return;
    }

    // Open topic in current week
    const openTopic = target.closest("[data-open-topic]");
    if (openTopic) {
      AppState.activeTopicId = openTopic.getAttribute("data-open-topic");
      AppState.view = "topic";
      window.scrollTo({ top: 0, behavior: "smooth" });
      render();
      return;
    }

    // Jump to specific week + topic (from archive search or flashcards)
    const jumpEl = target.closest("[data-jump-week]");
    if (jumpEl) {
      AppState.activeWeekId = jumpEl.getAttribute("data-jump-week");
      AppState.activeTopicId = jumpEl.getAttribute("data-jump-topic");
      AppState.view = "topic";
      window.scrollTo({ top: 0, behavior: "smooth" });
      render();
      return;
    }

    // Select archived week
    const selWeek = target.closest("[data-select-week]");
    if (selWeek) {
      AppState.activeWeekId = selWeek.getAttribute("data-select-week");
      AppState.specialtyFilter = "Alle";
      AppState.view = "week";
      window.scrollTo({ top: 0, behavior: "smooth" });
      render();
      return;
    }

    // Specialty filter
    const specBtn = target.closest("[data-filter-spec]");
    if (specBtn) {
      AppState.specialtyFilter = specBtn.getAttribute("data-filter-spec");
      render();
      return;
    }

    // Role switch
    const roleBtn = target.closest("[data-set-role]");
    if (roleBtn) {
      Store.setRoleFocus(roleBtn.getAttribute("data-set-role"));
      render();
      return;
    }

    // Toggle topic completion
    const doneBtn = target.closest("[data-toggle-done]");
    if (doneBtn) {
      Store.toggleTopicCompleted(doneBtn.getAttribute("data-toggle-done"));
      render();
      return;
    }

    // Complete & go to next
    const compNext = target.closest("[data-complete-and-next]");
    if (compNext) {
      Store.toggleTopicCompleted(compNext.getAttribute("data-complete-and-next"), true);
      const nextId = compNext.getAttribute("data-next-id");
      if (nextId) {
        AppState.activeTopicId = nextId;
        AppState.view = "topic";
      } else {
        AppState.view = "week";
      }
      window.scrollTo({ top: 0, behavior: "smooth" });
      render();
      return;
    }

    // Answer Mini-Case
    const caseBtn = target.closest("[data-answer-case]");
    if (caseBtn && !caseBtn.disabled) {
      const topicId = caseBtn.getAttribute("data-answer-case");
      const optId = caseBtn.getAttribute("data-option-id");
      Store.setCaseAnswer(topicId, optId);
      render();
      return;
    }

    // Reset Mini-Case
    const resetCase = target.closest("[data-reset-case]");
    if (resetCase) {
      Store.setCaseAnswer(resetCase.getAttribute("data-reset-case"), null);
      render();
      return;
    }

    // Flip Single Dogma Card
    const flipDogma = target.closest("[data-flip-dogma]");
    if (flipDogma) {
      const key = flipDogma.getAttribute("data-flip-dogma");
      AppState.flippedDogmas[key] = !AppState.flippedDogmas[key];
      const card = flipDogma.querySelector(".flip-card");
      if (card) card.classList.toggle("is-flipped", AppState.flippedDogmas[key]);
      flipDogma.setAttribute("aria-pressed", String(AppState.flippedDogmas[key]));
      return;
    }

    // Flip All Dogma Cards in Topic
    const flipAll = target.closest("[data-flip-all-dogmas]");
    if (flipAll) {
      const topicId = flipAll.getAttribute("data-flip-all-dogmas");
      const week = AppState.weeksCache[AppState.activeWeekId];
      const topic = week?.topics.find((t) => t.id === topicId);
      if (topic?.dogma_flips) {
        const allFlipped = topic.dogma_flips.every((_, i) => AppState.flippedDogmas[`${topicId}-df-${i}`]);
        topic.dogma_flips.forEach((_, i) => {
          AppState.flippedDogmas[`${topicId}-df-${i}`] = !allFlipped;
        });
        render();
      }
      return;
    }

    // Interactive Selector Tool
    const selOpt = target.closest("[data-select-tool-opt]");
    if (selOpt) {
      AppState.selectorChoices[selOpt.getAttribute("data-select-tool-opt")] =
        selOpt.getAttribute("data-opt-id");
      render();
      return;
    }

    // Interactive Checklist Toggle & Reset
    const chkBtn = target.closest("[data-toggle-check]");
    if (chkBtn) {
      Store.toggleChecklistStep(
        chkBtn.getAttribute("data-toggle-check"),
        chkBtn.getAttribute("data-step-id")
      );
      render();
      return;
    }
    const rstChk = target.closest("[data-reset-checklist]");
    if (rstChk) {
      Store.resetChecklist(rstChk.getAttribute("data-reset-checklist"));
      render();
      return;
    }

    // Flashcard Deck controls
    const deckFilter = target.closest("[data-deck-filter]");
    if (deckFilter) {
      AppState.deckFilter = deckFilter.getAttribute("data-deck-filter");
      AppState.deckIndex = 0;
      AppState.deckFlipped = false;
      render();
      return;
    }

    if (target.closest("#study-card-flip") || target.closest("#btn-reveal-card")) {
      AppState.deckFlipped = !AppState.deckFlipped;
      render();
      return;
    }

    const rateBtn = target.closest("[data-rate-card]");
    if (rateBtn) {
      const cardId = rateBtn.getAttribute("data-rate-card");
      const rating = rateBtn.getAttribute("data-rating");
      Store.rateCard(cardId, rating);
      AppState.deckFlipped = false;
      if (AppState.deckFilter !== "due" || rating === "again") {
        AppState.deckIndex += 1;
      }
      render();
      return;
    }

    // Reset all local progress
    if (target.closest("#btn-reset-progress")) {
      if (window.confirm("Möchtest du deinen gesamten lokalen Lernfortschritt und gemerkte Karten zurücksetzen?")) {
        Store.resetAllProgress();
        AppState.flippedDogmas = {};
        render();
      }
    }
  });

  // Live search input in Archive
  document.addEventListener("input", (e) => {
    if (e.target && e.target.id === "archive-search-input") {
      AppState.archiveQuery = e.target.value;
      render();
    }
  });

  // Keyboard support for accessible interactive cards (Enter / Space)
  document.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") {
      const interactive = e.target.closest("[role='button'][tabindex='0']");
      if (interactive) {
        e.preventDefault();
        interactive.click();
      }
    }
  });
}

// ============================================================================
// PWA Service Worker, Install-Prompt (Pixel 10) & Deep-Linking
// ============================================================================
let deferredInstallPrompt = null;

function setupPwa() {
  if (!window.location.protocol.startsWith("http")) return;

  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("./sw.js").catch(() => {
      // Offline-Fallback still works gracefully
    });
  }

  const installBtn = document.getElementById("install-app-btn");
  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    deferredInstallPrompt = event;
    if (installBtn) installBtn.classList.remove("hidden");
  });

  installBtn?.addEventListener("click", async () => {
    if (!deferredInstallPrompt) return;
    deferredInstallPrompt.prompt();
    await deferredInstallPrompt.userChoice;
    deferredInstallPrompt = null;
    installBtn.classList.add("hidden");
  });

  window.addEventListener("appinstalled", () => {
    if (installBtn) installBtn.classList.add("hidden");
  });
}

function applyUrlParams() {
  const params = new URLSearchParams(window.location.search);
  const reqWeek = params.get("week");
  const reqView = params.get("view");
  const reqTopic = params.get("topic");

  if (reqWeek && AppState.index?.weeks?.some((w) => w.week_id === reqWeek)) {
    AppState.activeWeekId = reqWeek;
  }
  if (reqView && ["week", "flashcards", "archive"].includes(reqView)) {
    AppState.view = reqView;
  }
  if (reqTopic) {
    AppState.activeTopicId = reqTopic;
    AppState.view = "topic";
  }
}

// ============================================================================
// Bootstrap
// ============================================================================
async function boot() {
  initStaticNavIcons();
  applyTheme();
  attachGlobalListeners();
  setupPwa();
  await loadIndex();
  applyUrlParams();
  await ensureAllWeeksLoaded();
  await render();
}

boot();

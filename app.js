import {
  UI,
  CAT_KEY_MAP,
  EXERCISES,
  DAY_THEMES,
  PRECISION_MENUS,
  FOOD_SWAPS,
  ACHIEVEMENTS,
  COACH_QUOTES,
  DAYS
} from "./data.js";
import { renderMuscleMap } from "./muscle-map.js";
import {
  loginWithGoogle,
  checkGoogleRedirect,
  registerWithEmail,
  loginWithEmail,
  resetUserPassword,
  logoutUser,
  subscribeAuth,
  loadCloudUserState,
  saveCloudUserState,
  formatFirebaseError
} from "./firebase-service.js";

const LOCAL_KEY = "home_beast_pro_v5_state";

function defaultState() {
  return {
    lang: "ar",
    voiceOn: false,
    currentDay: 1,
    mode: "bulk", // "bulk" | "cut" | "recomp"
    weight: 70,
    height: 175,
    age: 22,
    waist: 82,
    startTime: "18:00",
    endTime: "19:00",
    notifEnabled: false,
    lastNotifiedDate: "",
    completedDays: {},
    dayChecks: {},
    dayEnergy: {}, // { [dayNum]: "high" | "mid" | "low" }
    exerciseSwaps: {}, // { ["day_idx"]: "alt_ex_id" }
    exerciseLogs: {},
    progressLogs: []
  };
}

function loadLocal() {
  try {
    const raw =
      localStorage.getItem(LOCAL_KEY) ||
      localStorage.getItem("home_beast_pro_v3_state") ||
      localStorage.getItem("home_beast_pro_state_v1");
    if (raw) return { ...defaultState(), ...JSON.parse(raw) };
  } catch (e) {}
  return defaultState();
}

let state = loadLocal();
let currentUser = null;
let isGuestMode = false;
let authMode = "login";
let planMonth = 1;
let libCatKey = "all";
let syncTimer = null;
let deferredInstallPrompt = null;

function t(key, vars = {}) {
  let str = (UI[state.lang] && UI[state.lang][key]) || UI.ar[key] || key;
  for (const [k, v] of Object.entries(vars)) {
    str = str.replaceAll(`{${k}}`, v);
  }
  return str;
}

function saveState(syncNow = false) {
  try {
    localStorage.setItem(LOCAL_KEY, JSON.stringify(state));
  } catch (e) {}

  if (currentUser) {
    clearTimeout(syncTimer);
    const delay = syncNow ? 50 : 700;
    syncTimer = setTimeout(() => {
      saveCloudUserState(currentUser.uid, state, {
        displayName: currentUser.displayName || "",
        email: currentUser.email || ""
      });
    }, delay);
  }
}

function getDayStore(dayNum) {
  if (!state.dayChecks[dayNum]) {
    state.dayChecks[dayNum] = { workouts: {}, meals: {}, cups: 0, sleep: false };
  }
  return state.dayChecks[dayNum];
}

function getEffectiveExerciseId(dayNum, idx, defaultId) {
  const key = `${dayNum}_${idx}`;
  const swapped = state.exerciseSwaps[key];
  return swapped && EXERCISES[swapped] ? swapped : defaultId;
}

/* ==================== COACH SUBTITLE / NO AUDIO ==================== */
let lastHypeIdx = -1;

function pickCoachQuote(bucket = "hype") {
  const arr = (COACH_QUOTES[bucket] && COACH_QUOTES[bucket][state.lang]) || COACH_QUOTES.hype.ar;
  let idx = Math.floor(Math.random() * arr.length);
  if (arr.length > 1 && idx === lastHypeIdx) idx = (idx + 1) % arr.length;
  lastHypeIdx = idx;
  return arr[idx];
}

function speakCoach(text, updateSubtitle = false) {
  if (updateSubtitle) {
    const subEl = document.getElementById("player-coach-line");
    if (subEl) subEl.textContent = `💪 "${text}"`;
  }
}

/* ==================== PRECISION GRAM NUTRITION & BODY FAT % ==================== */
function computeDailyMacros() {
  const w = Math.max(40, Math.min(180, Number(state.weight) || 70));
  const h = Math.max(130, Math.min(220, Number(state.height) || 175));
  const a = Math.max(15, Math.min(75, Number(state.age) || 22));
  const waist = Math.max(55, Math.min(160, Number(state.waist) || 82));

  const bmr = 10 * w + 6.25 * h - 5 * a + 5;
  const tdee = bmr * 1.48;

  let targetCals = tdee;
  let proteinPerKg = 2.0;
  let fatPerKg = 0.85;

  if (state.mode === "bulk") {
    targetCals = tdee + 300;
    proteinPerKg = 2.0;
    fatPerKg = 0.85;
  } else if (state.mode === "cut") {
    targetCals = Math.max(1450, tdee - 420);
    proteinPerKg = 2.2;
    fatPerKg = 0.7;
  } else {
    targetCals = tdee;
    proteinPerKg = 2.0;
    fatPerKg = 0.8;
  }

  const proteinG = Math.round(w * proteinPerKg);
  const fatG = Math.round(w * fatPerKg);
  const carbsG = Math.max(80, Math.round((targetCals - proteinG * 4 - fatG * 9) / 4));
  const waterL = (w * 0.042).toFixed(1);
  const waterCups = Math.max(8, Math.round((w * 42) / 250));
  const scale = Math.max(0.62, Math.min(1.55, targetCals / 2550));

  // Estimated Body Fat % (US Navy / YMCA athletic approximation)
  const rawBf = ((waist * 0.74 - w * 0.082 - 44.74) / w) * 100;
  const bfPct = Math.max(6, Math.min(45, rawBf));
  const leanMass = (w * (1 - bfPct / 100)).toFixed(1);

  return {
    cals: Math.round(targetCals),
    protein: proteinG,
    carbs: carbsG,
    fats: fatG,
    waterL,
    waterCups,
    scale,
    bfPct: bfPct.toFixed(1),
    leanMass
  };
}

function scaleMeal(meal, scale, lang) {
  let mKcal = 0, mP = 0, mC = 0, mF = 0;
  const rows = meal.items.map(it => {
    const rawG = it.g * scale;
    const grams = rawG >= 50 ? Math.round(rawG / 5) * 5 : Math.max(5, Math.round(rawG));
    const ratio = grams / 100;
    mKcal += it.kcal * ratio;
    mP += it.p * ratio;
    mC += it.c * ratio;
    mF += it.f * ratio;
    const unitTxt = it.unit === "ml" ? (lang === "ar" ? "مل" : "ml") : (lang === "ar" ? "جم" : "g");
    const extraNote = lang === "ar" ? (it.noteAr || "") : (it.noteEn || "");
    return {
      label: `${it[lang]} ${extraNote}`.trim(),
      amount: `${grams} ${unitTxt}`
    };
  });

  return {
    rows,
    kcal: Math.round(mKcal),
    p: Math.round(mP),
    c: Math.round(mC),
    f: Math.round(mF)
  };
}

function buildFoodSwapsHtml() {
  const lang = state.lang;
  return FOOD_SWAPS.map(group => `
    <div style="background:#070B14; border:1.5px solid #334155; border-radius:12px; padding:10px 12px; margin-bottom:8px;">
      <div style="color:#FDE047; font-size:0.9rem; font-weight:900; margin-bottom:6px;">${group.cat[lang]}</div>
      ${group.options.map(opt => `<div style="font-size:0.86rem; color:#E2E8F0; margin-bottom:3px;">• ${opt[lang]}</div>`).join("")}
    </div>
  `).join("");
}

/* ==================== STREAK & ACHIEVEMENTS ==================== */
function computeStreak() {
  let best = 0, cur = 0;
  for (let d = 1; d <= 90; d++) {
    if (state.completedDays[d]) {
      cur++;
      if (cur > best) best = cur;
    } else {
      cur = 0;
    }
  }
  return best;
}

function getUnlockedBadges() {
  const doneCount = Object.values(state.completedDays).filter(Boolean).length;
  const fullWaterDays = Object.values(state.dayChecks).filter(c => (c.cups || 0) >= 8).length;
  return {
    day1: doneCount >= 1,
    day7: doneCount >= 7,
    water5: fullWaterDays >= 5,
    day14: doneCount >= 14,
    day30: doneCount >= 30,
    day45: doneCount >= 45,
    day60: doneCount >= 60,
    day90: doneCount >= 90
  };
}

/* ==================== LANGUAGE & DIRECTION ==================== */
function applyLanguage() {
  const isAr = state.lang === "ar";
  document.documentElement.lang = isAr ? "ar" : "en";
  document.documentElement.dir = isAr ? "rtl" : "ltr";

  document.getElementById("auth-lang-btn").textContent = isAr ? "English 🇬🇧" : "العربية 🇪🇬";
  document.getElementById("app-lang-btn").textContent = isAr ? "EN" : "عربي";
  document.getElementById("voice-toggle-btn").textContent = state.voiceOn ? "🔊" : "🔇";

  document.getElementById("auth-welcome").textContent = t("authWelcome");
  document.getElementById("auth-sub").textContent = t("authSub");
  document.getElementById("google-btn-txt").textContent = t("googleBtn");
  document.getElementById("auth-or-txt").textContent = t("orEmail");
  document.getElementById("tab-btn-login").textContent = t("tabLogin");
  document.getElementById("tab-btn-signup").textContent = t("tabSignup");
  document.getElementById("auth-name").placeholder = t("namePlaceholder");
  document.getElementById("auth-email").placeholder = t("emailPlaceholder");
  document.getElementById("auth-pass").placeholder = t("passPlaceholder");
  document.getElementById("auth-submit-btn").textContent = authMode === "login" ? t("loginSubmit") : t("signupSubmit");
  document.getElementById("forgot-pass-btn").textContent = t("forgotPass");
  document.getElementById("guest-mode-btn").textContent = t("guestBtn");

  document.getElementById("install-banner").textContent = t("installBanner");
  document.getElementById("header-app-title").textContent = "💪 " + t("appTitle");
  document.getElementById("nav-today-lbl").textContent = t("navToday");
  document.getElementById("nav-plan-lbl").textContent = t("navPlan");
  document.getElementById("nav-lib-lbl").textContent = t("navLibrary");
  document.getElementById("nav-nut-lbl").textContent = t("navNutrition");
  document.getElementById("nav-set-lbl").textContent = t("navSettings");

  document.getElementById("prev-day-btn").textContent = t("prev");
  document.getElementById("next-day-btn").textContent = t("next");
  document.getElementById("energy-title-lbl").textContent = t("energyTitle");
  document.getElementById("en-high-btn").textContent = t("energyHigh");
  document.getElementById("en-mid-btn").textContent = t("energyMid");
  document.getElementById("en-low-btn").textContent = t("energyLow");
  document.getElementById("start-live-workout-btn").textContent = t("startLiveBtn");
  document.getElementById("player-hype-btn").textContent = t("hypeBtn");

  document.getElementById("timer-title-lbl").textContent = t("timerTitle");
  document.querySelectorAll(".t-btn[data-sec]").forEach(btn => {
    btn.textContent = `${btn.dataset.sec} ${t("sec")}`;
  });
  document.getElementById("timer-reset-btn").textContent = t("timerReset");
  document.getElementById("workouts-title-lbl").textContent = t("workoutsTitle");
  document.getElementById("meals-title-lbl").textContent = t("mealsTitle");
  document.getElementById("toggle-today-swaps").textContent = t("swapsToggleBtn");
  document.getElementById("water-title-lbl").textContent = t("waterTitle");
  document.getElementById("sleep-title-lbl").textContent = t("sleepTitle");
  document.getElementById("sleep-sub-lbl").textContent = t("sleepSub");

  document.getElementById("plan-title-lbl").textContent = t("planTitle");
  document.getElementById("plan-sub-lbl").textContent = t("planSub");
  document.getElementById("m1-btn").textContent = t("month1");
  document.getElementById("m2-btn").textContent = t("month2");
  document.getElementById("m3-btn").textContent = t("month3");
  document.getElementById("badges-title-lbl").textContent = t("badgesTitle");
  document.getElementById("log-title-lbl").textContent = t("logTitle");
  document.getElementById("log-weight-lbl").textContent = t("weightLbl");
  document.getElementById("log-waist-lbl").textContent = t("waistLbl");
  document.getElementById("save-log-btn").textContent = t("saveLogBtn");

  document.getElementById("lib-tip-box").textContent = t("libTip");
  document.getElementById("nut-goal-title").textContent = t("nutGoalTitle");
  document.getElementById("mode-bulk-btn").innerHTML = `${t("bulkBtn")}<br><span style="font-size:0.74rem;">${t("bulkSub")}</span>`;
  document.getElementById("mode-cut-btn").innerHTML = `${t("cutBtn")}<br><span style="font-size:0.74rem;">${t("cutSub")}</span>`;
  document.getElementById("mode-recomp-btn").innerHTML = `${t("recompBtn")}<br><span style="font-size:0.74rem;">${t("recompSub")}</span>`;
  document.getElementById("weight-in-lbl").textContent = t("weightInLbl");
  document.getElementById("height-in-lbl").textContent = t("heightInLbl");
  document.getElementById("age-in-lbl").textContent = t("ageInLbl");
  document.getElementById("waist-nut-lbl").textContent = t("waistNutLbl");
  document.getElementById("calc-cals-lbl").textContent = t("calsLbl");
  document.getElementById("calc-protein-lbl").textContent = t("proteinLbl");
  document.getElementById("calc-carbs-lbl").textContent = t("carbsLbl");
  document.getElementById("calc-fats-lbl").textContent = t("fatsLbl");
  document.getElementById("calc-bf-lbl").textContent = t("bfLbl");
  document.getElementById("calc-lean-lbl").textContent = t("leanLbl");
  document.getElementById("calc-water-lbl").textContent = t("waterLbl");
  document.getElementById("weekly-menus-title").textContent = t("weeklyMenusTitle");

  document.getElementById("account-title-lbl").textContent = t("accountTitle");
  document.getElementById("signout-btn").textContent = t("signOutBtn");
  document.getElementById("guest-login-cta").textContent = t("loginNowBtn");
  document.getElementById("sched-title-lbl").textContent = t("schedTitle");
  document.getElementById("sched-sub-lbl").textContent = t("schedSub");
  document.getElementById("start-time-lbl").textContent = t("startTimeLbl");
  document.getElementById("end-time-lbl").textContent = t("endTimeLbl");
  document.getElementById("save-sched-btn").textContent = t("saveSchedBtn");
  document.getElementById("enable-notif-btn").textContent = t("notifBtn");
  document.getElementById("download-ics-btn").textContent = t("icsBtn");
  document.getElementById("ics-note-box").textContent = t("icsNote");
  document.getElementById("backup-btn").textContent = t("backupBtn");
  document.getElementById("reset-btn").textContent = t("resetBtn");
  document.getElementById("privacy-link").textContent = t("privacyLink");

  document.getElementById("win-next-btn").textContent = t("winNextBtn");
  document.getElementById("win-close-btn").textContent = t("closeBtn");

  renderAll();
}

function toggleLanguage() {
  state.lang = state.lang === "ar" ? "en" : "ar";
  saveState();
  applyLanguage();
}

/* ==================== AUTH FLOW ==================== */
function showAuthError(msg) {
  const el = document.getElementById("auth-err");
  el.textContent = msg;
  el.classList.add("show");
}

function clearAuthError() {
  document.getElementById("auth-err").classList.remove("show");
}

function setAuthMode(mode) {
  authMode = mode;
  clearAuthError();
  document.getElementById("tab-btn-login").classList.toggle("active", mode === "login");
  document.getElementById("tab-btn-signup").classList.toggle("active", mode === "signup");
  document.getElementById("name-field-wrap").style.display = mode === "signup" ? "block" : "none";
  document.getElementById("auth-submit-btn").textContent = mode === "login" ? t("loginSubmit") : t("signupSubmit");
}

function showAppShell() {
  document.getElementById("auth-screen").style.display = "none";
  document.getElementById("app-shell").style.display = "block";
  updateProfileUI();
  renderAll();
}

function showAuthScreen() {
  document.getElementById("app-shell").style.display = "none";
  document.getElementById("auth-screen").style.display = "flex";
}

function updateProfileUI() {
  const avatarEl = document.getElementById("user-avatar");
  const nameEl = document.getElementById("profile-name");
  const emailEl = document.getElementById("profile-email");
  const syncEl = document.getElementById("profile-sync-status");
  const dotEl = document.getElementById("sync-dot");
  const signoutBtn = document.getElementById("signout-btn");
  const guestCta = document.getElementById("guest-login-cta");

  if (currentUser) {
    const disp = currentUser.displayName || (currentUser.email ? currentUser.email.split("@")[0] : "Beast");
    nameEl.textContent = disp;
    emailEl.textContent = currentUser.email || "";
    syncEl.textContent = t("syncOnline");
    dotEl.classList.remove("guest");
    signoutBtn.style.display = "block";
    guestCta.style.display = "none";
    if (currentUser.photoURL) {
      avatarEl.innerHTML = `<img src="${currentUser.photoURL}" alt="avatar" />`;
    } else {
      avatarEl.textContent = disp.charAt(0).toUpperCase();
    }
  } else {
    nameEl.textContent = state.lang === "ar" ? "وضع الضيف (بدون حساب)" : "Guest Mode";
    emailEl.textContent = "";
    syncEl.textContent = t("syncGuest");
    dotEl.classList.add("guest");
    avatarEl.textContent = "💪";
    signoutBtn.style.display = "none";
    guestCta.style.display = "block";
  }
}

/* ==================== RENDERING ==================== */
function getRank(doneCount) {
  const ranks = UI[state.lang].ranks;
  if (doneCount >= 80) return ranks[4];
  if (doneCount >= 50) return ranks[3];
  if (doneCount >= 25) return ranks[2];
  if (doneCount >= 7)  return ranks[1];
  return ranks[0];
}

function fmtRatio(a, b) {
  return `\u2066${a} / ${b}\u2069`;
}

function updateHeaderStats() {
  const doneCount = Object.values(state.completedDays).filter(Boolean).length;
  const pct = Math.round((doneCount / 90) * 100);
  const unit = state.lang === "ar" ? "يوم" : "d";
  document.getElementById("rank-pill").textContent = `${getRank(doneCount)} • \u2066${doneCount}\u2069 ${unit}`;
  document.getElementById("streak-pill").textContent = t("streakLbl", { s: computeStreak() });
  document.getElementById("overall-fill").style.width = `${pct}%`;
  document.getElementById("overall-label").textContent = `${fmtRatio(doneCount, 90)} (\u2066${pct}%\u2069)`;
}

function gifImgTag(exId, altText, cssClass = "card-gif-img") {
  return `<img class="${cssClass}" src="./gifs/${exId}.gif" alt="${altText}" loading="lazy" onerror="this.onerror=null; this.src='./gifs/${exId}.gif';" />`;
}

function buildHowToHtml(exId, ex) {
  const lang = state.lang;
  const info = ex[lang];
  const stars = "★".repeat(ex.level || 1) + "☆".repeat(3 - (ex.level || 1));
  const stepsHtml = info.steps.map(s => `<li>${s}</li>`).join("");
  const muscleSvg = renderMuscleMap(ex.primary, ex.secondary, lang);

  return `
    ${muscleSvg}
    <div style="font-size:0.86rem; color:#7DD3FC; margin-bottom:8px; font-weight:900;">${t("diffLbl")} ${stars}</div>
    <ol>${stepsHtml}</ol>
    <div class="note-box n-breath"><strong>${t("breathingLbl")}</strong> ${info.breathing}</div>
    <div class="note-box n-warn"><strong>${t("mistakeLbl")}</strong> ${info.mistakes}</div>
    <div class="note-box n-tip"><strong>${t("tipLbl")}</strong> ${info.tip}</div>
  `;
}

function formatOverloadBanner(exId) {
  const log = state.exerciseLogs[exId];
  const isAr = state.lang === "ar";
  if (!log) {
    return isAr
      ? "📈 التطور التدريجي: سجّل عدّاتك ووزن الشنطة اليوم للمقارنة في الجلسة القادمة."
      : "📈 Progressive Overload: Log your reps & extra weight today to beat it next session.";
  }
  const nextTarget = Number(log.reps || 10) + 1;
  return isAr
    ? `📈 آخر أداء: <strong>${log.reps} عدة</strong> × <strong>${log.weight || 0} كجم</strong> ← هدف اليوم: <strong>${nextTarget} عدة!</strong>`
    : `📈 Last session: <strong>${log.reps} reps</strong> × <strong>${log.weight || 0} kg</strong> → Today's target: <strong>${nextTarget} reps!</strong>`;
}

function renderToday() {
  const lang = state.lang;
  const isAr = lang === "ar";
  const dayData = DAYS[state.currentDay - 1];
  const store = getDayStore(state.currentDay);
  const theme = DAY_THEMES[String(dayData.dow)] || DAY_THEMES["1"];

  document.documentElement.style.setProperty("--day-accent", theme.accent);
  document.documentElement.style.setProperty("--day-accent2", theme.accent2);
  const hero = document.getElementById("hero-card");
  hero.style.background = theme.bgGrad;
  hero.style.borderColor = theme.accent;

  document.getElementById("day-num-label").textContent = t("dayOf90", { d: dayData.day });
  document.getElementById("day-theme-badge").textContent = theme.badge[lang];
  document.getElementById("day-title").textContent = dayData.title[lang];
  document.getElementById("day-focus").textContent = `${dayData.phase[lang]} • ${dayData.focus[lang]}`;
  document.getElementById("day-quote").textContent = `🔥 "${dayData.quote[lang]}"`;
  document.getElementById("rest-guide-line").textContent = `${t("weekLabel", { w: dayData.week })} — ⏱️ ${dayData.restGuide[lang]}`;

  // Energy pills state
  const curEn = state.dayEnergy[state.currentDay] || "high";
  document.querySelectorAll(".en-btn[data-energy]").forEach(b => {
    b.classList.toggle("active", b.dataset.energy === curEn);
  });

  document.getElementById("prev-day-btn").disabled = state.currentDay <= 1;
  document.getElementById("next-day-btn").disabled = state.currentDay >= 90;

  // Workouts with 2D Comic Muscle GIF + 1-Tap Swap + Overload
  const wList = document.getElementById("workout-list");
  wList.innerHTML = "";
  let wDone = 0;

  dayData.workouts.forEach((w, idx) => {
    const effId = getEffectiveExerciseId(state.currentDay, idx, w.id);
    const ex = EXERCISES[effId];
    const info = ex[lang];
    const isDone = !!store.workouts[idx];
    if (isDone) wDone++;

    const card = document.createElement("div");
    card.className = "ex-card" + (isDone ? " done" : "");
    card.style.setProperty("--ex-color", ex.color || "#38BDF8");

    const tSec = ex.timerSec || 60;
    const tBtnLbl = ex.timerSec ? t("plankBtn", { s: tSec }) : t("restBtn", { s: tSec });
    const prevLog = state.exerciseLogs[effId] || { reps: 12, weight: 0 };

    card.innerHTML = `
      <div class="ex-row">
        <div class="check-btn" data-widx="${idx}">${isDone ? "✓" : ""}</div>
        <div class="ex-body">
          <span class="ex-cat-tag">${info.cat}</span>
          <div class="ex-name">${info.name}</div>
          <div class="card-gif-wrap">${gifImgTag(effId, info.name)}</div>
          <div class="badges-row">
            <span class="big-badge sets">📌 ${w.sets[lang]}</span>
            <span class="big-badge reps">🔁 ${w.reps[lang]}</span>
            <span class="big-badge equip">🎒 ${info.equip}</span>
          </div>
          <div class="overload-strip">${formatOverloadBanner(effId)}</div>
          <div class="ex-actions">
            <button type="button" class="act-btn" data-howto="howto-${idx}">${t("howToBtn")}</button>
            <button type="button" class="act-btn perf" data-perf="perf-${idx}">${t("logPerfBtn")}</button>
            <button type="button" class="act-btn swap" data-swapidx="${idx}" data-curid="${effId}">${t("swapExBtn")}</button>
            <button type="button" class="act-btn timer" data-qtimer="${tSec}" data-qlabel="${info.name.replace(/"/g, "")}">${tBtnLbl}</button>
          </div>
        </div>
      </div>
      <div class="perf-panel" id="perf-${idx}">
        <div class="perf-row">
          <div class="field-box" style="margin-bottom:0;">
            <label>${isAr ? "العدّات المنجزة" : "Reps Done"}</label>
            <input type="number" class="styled-input" id="in-reps-${idx}" value="${prevLog.reps}" min="1" max="200" />
          </div>
          <div class="field-box" style="margin-bottom:0;">
            <label>${isAr ? "الوزن (كجم)" : "Weight (kg)"}</label>
            <input type="number" step="0.5" class="styled-input" id="in-wt-${idx}" value="${prevLog.weight}" min="0" max="150" />
          </div>
          <button type="button" class="t-btn go" style="padding:11px 14px;" data-saveperf="${effId}" data-pidx="${idx}">${isAr ? "حفظ" : "Save"}</button>
        </div>
      </div>
      <div class="howto-panel" id="howto-${idx}">${buildHowToHtml(effId, ex)}</div>
    `;
    wList.appendChild(card);
  });
  document.getElementById("workout-count").textContent = fmtRatio(wDone, dayData.workouts.length);

  // Daily Precision Gram-Scaled Meals
  const macros = computeDailyMacros();
  const dayMenu = PRECISION_MENUS[dayData.menuIdx % PRECISION_MENUS.length];
  const modeBadge = state.mode === "bulk" ? t("bulkBtn") : (state.mode === "cut" ? t("cutBtn") : t("recompBtn"));

  document.getElementById("today-menu-banner").innerHTML = `
    <div style="color:#FDE047; font-weight:900; font-size:0.95rem;">${dayMenu.title[lang]} (${modeBadge})</div>
    <div style="color:#7DD3FC; margin-top:3px;">🎯 ${macros.cals} kcal • ${macros.protein}g P • ${macros.carbs}g C • ${macros.fats}g F</div>
  `;
  document.getElementById("today-swaps-box").innerHTML = buildFoodSwapsHtml();

  const mList = document.getElementById("today-meals-list");
  mList.innerHTML = "";
  let mDone = 0;
  const mealColors = ["#F59E0B", "#22C55E", "#38BDF8", "#A855F7"];

  dayMenu.meals.forEach((m, i) => {
    const isDone = !!store.meals[m.id];
    if (isDone) mDone++;
    const scaled = scaleMeal(m, macros.scale, lang);
    const itemsHtml = scaled.rows.map(r => `
      <li class="gram-item">
        <span>${r.label}</span>
        <span class="gram-val">${r.amount}</span>
      </li>
    `).join("");

    const card = document.createElement("div");
    card.className = "ex-card" + (isDone ? " done" : "");
    card.style.setProperty("--ex-color", mealColors[i % mealColors.length]);
    card.innerHTML = `
      <div class="ex-row">
        <div class="check-btn" data-mid="${m.id}">${isDone ? "✓" : ""}</div>
        <div class="ex-body">
          <div class="ex-name">${m.name[lang]}</div>
          <ul class="gram-list">${itemsHtml}</ul>
          <span class="big-badge sets">🔥 ${scaled.kcal} kcal • ${scaled.p}g P • ${scaled.c}g C • ${scaled.f}g F</span>
        </div>
      </div>
    `;
    mList.appendChild(card);
  });
  document.getElementById("meal-count").textContent = fmtRatio(mDone, dayMenu.meals.length);

  // Water Cups
  const cupsWrap = document.getElementById("water-cups");
  cupsWrap.innerHTML = "";
  const cupsCount = store.cups || 0;
  for (let i = 1; i <= 8; i++) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "cup-btn" + (i <= cupsCount ? " filled" : "");
    btn.textContent = i <= cupsCount ? `💧 ${i}` : `🥛 ${i}`;
    btn.addEventListener("click", () => {
      store.cups = i === cupsCount ? i - 1 : i;
      saveState();
      renderToday();
    });
    cupsWrap.appendChild(btn);
  }
  document.getElementById("water-count").textContent = `${fmtRatio(cupsCount, 8)} ${t("cupsUnit")}`;

  // Sleep
  const sleepCard = document.getElementById("sleep-card");
  sleepCard.className = "ex-card" + (store.sleep ? " done" : "");
  document.getElementById("sleep-check-btn").textContent = store.sleep ? "✓" : "";

  // Complete Day CTA
  const cBtn = document.getElementById("complete-day-btn");
  const isDayDone = !!state.completedDays[state.currentDay];
  cBtn.className = isDayDone ? "complete-cta completed" : "complete-cta";
  cBtn.textContent = isDayDone ? t("completedBtn") : t("completeBtn");

  updateHeaderStats();
  updateScheduleBanner();
}

function renderPlanGrid() {
  const grid = document.getElementById("days-grid");
  grid.innerHTML = "";
  const start = (planMonth - 1) * 30 + 1;
  const end = planMonth * 30;
  for (let d = start; d <= end; d++) {
    const info = DAYS[d - 1];
    const isDone = !!state.completedDays[d];
    const isCur = d === state.currentDay;
    const theme = DAY_THEMES[String(info.dow)];
    const cell = document.createElement("button");
    cell.type = "button";
    cell.className = "day-cell" + (isDone ? " done" : "") + (isCur ? " current" : "");
    if (!isDone && !isCur) cell.style.borderTop = `4px solid ${theme.accent}`;
    cell.innerHTML = `<span class="dc-num">${d}</span><span class="dc-tag">${isDone ? t("doneTag") : (info.isRest ? t("restTag") : t("workTag"))}</span>`;
    cell.addEventListener("click", () => {
      state.currentDay = d;
      saveState();
      switchTab("today");
      renderToday();
    });
    grid.appendChild(cell);
  }
}

function renderBadges() {
  const wrap = document.getElementById("badges-grid");
  const unlocked = getUnlockedBadges();
  const lang = state.lang;
  wrap.innerHTML = ACHIEVEMENTS.map(b => `
    <div class="badge-item ${unlocked[b.id] ? "unlocked" : ""}">
      <span style="font-size:1.45rem;">${b.icon}</span>
      <span>${b[lang]}</span>
    </div>
  `).join("");
}

function renderProgressChart() {
  const box = document.getElementById("progress-chart-box");
  const logs = [...state.progressLogs].reverse().filter(l => !isNaN(parseFloat(l.weight)));
  if (logs.length < 2) {
    box.innerHTML = "";
    return;
  }
  const weights = logs.map(l => parseFloat(l.weight));
  const minW = Math.min(...weights) - 2;
  const maxW = Math.max(...weights) + 2;
  const span = Math.max(1, maxW - minW);
  const W = 320, H = 110, pad = 18;
  const pts = weights.map((val, idx) => {
    const x = pad + (idx / (weights.length - 1)) * (W - pad * 2);
    const y = H - pad - ((val - minW) / span) * (H - pad * 2);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  }).join(" ");

  const circles = weights.map((val, idx) => {
    const x = pad + (idx / (weights.length - 1)) * (W - pad * 2);
    const y = H - pad - ((val - minW) / span) * (H - pad * 2);
    return `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="4" fill="#38BDF8" /><text x="${x.toFixed(1)}" y="${(y - 7).toFixed(1)}" text-anchor="middle" fill="#FDE047" font-size="9" font-weight="bold">${val}</text>`;
  }).join("");

  box.innerHTML = `
    <div style="background:#070B14; border:1.5px solid #334155; border-radius:12px; padding:8px;">
      <div style="font-size:0.8rem; color:#7DD3FC; margin-bottom:4px;">📈 ${state.lang === "ar" ? "منحنى تطور الوزن (كجم)" : "Weight Trend (kg)"}</div>
      <svg viewBox="0 0 ${W} ${H}" style="width:100%; height:110px; display:block;">
        <polyline fill="none" stroke="#38BDF8" stroke-width="2.5" points="${pts}" />
        ${circles}
      </svg>
    </div>
  `;
}

function renderProgressLogs() {
  renderProgressChart();
  const wrap = document.getElementById("progress-history");
  if (!state.progressLogs.length) {
    wrap.innerHTML = `<div style="font-size:0.86rem; color:#94A3B8; text-align:center;">${t("noLogs")}</div>`;
    return;
  }
  const kg = state.lang === "ar" ? "كجم" : "kg";
  const cm = state.lang === "ar" ? "سم" : "cm";
  wrap.innerHTML = state.progressLogs.map(item => `
    <div style="background:#070B14; border:1.5px solid #334155; border-radius:10px; padding:9px 12px; margin-bottom:7px; display:flex; justify-content:space-between; font-size:0.88rem;">
      <span>📅 ${t("dayShort")} ${item.day} (${item.date})</span>
      <span style="color:#7DD3FC;">⚖️ ${item.weight} ${kg} | 📏 ${item.waist} ${cm}</span>
    </div>
  `).join("");
}

function renderLibrary() {
  const lang = state.lang;
  const fRow = document.getElementById("lib-filters");
  fRow.innerHTML = "";
  UI[lang].cats.forEach(catLabel => {
    const key = CAT_KEY_MAP[catLabel] || "all";
    const b = document.createElement("button");
    b.type = "button";
    b.className = "filter-chip" + (key === libCatKey ? " active" : "");
    b.textContent = catLabel;
    b.addEventListener("click", () => { libCatKey = key; renderLibrary(); });
    fRow.appendChild(b);
  });

  const list = document.getElementById("library-list");
  list.innerHTML = "";
  Object.entries(EXERCISES).forEach(([id, ex]) => {
    if (libCatKey !== "all" && ex.catKey !== libCatKey) return;
    const info = ex[lang];
    const card = document.createElement("div");
    card.className = "ex-card";
    card.style.setProperty("--ex-color", ex.color || "#38BDF8");
    card.innerHTML = `
      <span class="ex-cat-tag">${info.cat}</span>
      <div class="ex-name">${info.name}</div>
      <div class="card-gif-wrap">${gifImgTag(id, info.name)}</div>
      <div style="font-size:0.82rem; color:#94A3B8; margin-bottom:8px;">🎒 ${info.equip}</div>
      <div class="howto-panel open" style="margin-top:8px;">${buildHowToHtml(id, ex)}</div>
    `;
    list.appendChild(card);
  });
}

function renderNutrition() {
  const lang = state.lang;
  document.getElementById("weight-input").value = state.weight || 70;
  document.getElementById("height-input").value = state.height || 175;
  document.getElementById("age-input").value = state.age || 22;
  document.getElementById("waist-nut-input").value = state.waist || 82;

  document.getElementById("mode-bulk-btn").classList.toggle("active", state.mode === "bulk");
  document.getElementById("mode-cut-btn").classList.toggle("active", state.mode === "cut");
  document.getElementById("mode-recomp-btn").classList.toggle("active", state.mode === "recomp");

  const macros = computeDailyMacros();
  const gUnit = lang === "ar" ? "جم" : "g";
  const kgUnit = lang === "ar" ? "كجم" : "kg";
  const lUnit = lang === "ar" ? "لتر" : "L";
  const cupUnit = lang === "ar" ? "كوب" : "cups";

  document.getElementById("calc-cals").textContent = `${macros.cals} kcal`;
  document.getElementById("calc-protein").textContent = `${macros.protein} ${gUnit}`;
  document.getElementById("calc-carbs").textContent = `${macros.carbs} ${gUnit}`;
  document.getElementById("calc-fats").textContent = `${macros.fats} ${gUnit}`;
  document.getElementById("calc-bf").textContent = `${macros.bfPct}%`;
  document.getElementById("calc-lean").textContent = `${macros.leanMass} ${kgUnit}`;
  document.getElementById("calc-water").textContent = `${macros.waterL} ${lUnit} (${macros.waterCups} ${cupUnit})`;

  document.getElementById("food-swaps-nut-box").innerHTML = buildFoodSwapsHtml();

  const wrap = document.getElementById("weekly-menus-preview");
  wrap.innerHTML = PRECISION_MENUS.map((menu, idx) => {
    let dayKcal = 0, dayP = 0, dayC = 0, dayF = 0;
    const mealsHtml = menu.meals.map(ml => {
      const sc = scaleMeal(ml, macros.scale, lang);
      dayKcal += sc.kcal; dayP += sc.p; dayC += sc.c; dayF += sc.f;
      return `
        <div style="margin-bottom:8px;">
          <div style="color:#7DD3FC; font-size:0.9rem; font-weight:900;">${ml.name[lang]} (${sc.kcal} kcal • ${sc.p}g P)</div>
          <ul class="gram-list">
            ${sc.rows.map(r => `<li class="gram-item"><span>${r.label}</span><span class="gram-val">${r.amount}</span></li>`).join("")}
          </ul>
        </div>
      `;
    }).join("");

    return `
      <div class="ex-card" style="--ex-color:${DAY_THEMES[String(idx + 1)].accent};">
        <div class="ex-name">${menu.title[lang]}</div>
        <div style="font-size:0.84rem; color:#FDE047; margin-bottom:8px;">🎯 ${dayKcal} kcal • ${dayP}g P • ${dayC}g C • ${dayF}g F</div>
        ${mealsHtml}
      </div>
    `;
  }).join("");
}

function renderAll() {
  renderToday();
  renderPlanGrid();
  renderBadges();
  renderProgressLogs();
  renderLibrary();
  renderNutrition();
  updateProfileUI();
  updateTimerUI();
  document.getElementById("start-time-input").value = state.startTime || "18:00";
  document.getElementById("end-time-input").value = state.endTime || "19:00";
}

/* ==================== GUIDED LIVE WORKOUT PLAYER + MOTIVATIONAL VOICE COACH ==================== */
let playerState = {
  active: false,
  exIdx: 0,
  setNum: 1,
  totalSets: 3,
  isResting: false,
  restLeft: 60,
  restInterval: null,
  hypeInterval: null
};

function parseSetsCount(setsStr) {
  const m = String(setsStr || "").match(/(\d+)/);
  return m ? Math.max(1, Math.min(8, Number(m[1]))) : 3;
}

function stopPlayerTimers() {
  if (playerState.restInterval) { clearInterval(playerState.restInterval); playerState.restInterval = null; }
  if (playerState.hypeInterval) { clearInterval(playerState.hypeInterval); playerState.hypeInterval = null; }
}

function startActiveSetHypeLoop() {
  if (playerState.hypeInterval) clearInterval(playerState.hypeInterval);
  playerState.hypeInterval = setInterval(() => {
    if (!playerState.active || playerState.isResting) return;
    speakCoach(pickCoachQuote("hype"), true);
  }, 11000);
}

function openLivePlayer() {
  const dayData = DAYS[state.currentDay - 1];
  if (!dayData || !dayData.workouts.length) return;
  stopPlayerTimers();
  playerState = {
    active: true,
    exIdx: 0,
    setNum: 1,
    totalSets: parseSetsCount(dayData.workouts[0].sets.en),
    isResting: false,
    restLeft: 60,
    restInterval: null,
    hypeInterval: null
  };
  document.getElementById("live-player-modal").classList.add("open");
  renderLivePlayer(true);
  startActiveSetHypeLoop();
}

function closeLivePlayer() {
  stopPlayerTimers();
  playerState.active = false;
  document.getElementById("live-player-modal").classList.remove("open");
  renderToday();
}

function renderLivePlayer(announce = false) {
  const lang = state.lang;
  const isAr = lang === "ar";
  const dayData = DAYS[state.currentDay - 1];
  const w = dayData.workouts[playerState.exIdx];
  const effId = getEffectiveExerciseId(state.currentDay, playerState.exIdx, w.id);
  const ex = EXERCISES[effId];
  const info = ex[lang];

  document.getElementById("player-ex-progress").textContent = isAr
    ? `تمرين ${playerState.exIdx + 1} من ${dayData.workouts.length}`
    : `Exercise ${playerState.exIdx + 1} of ${dayData.workouts.length}`;
  document.getElementById("player-ex-name").textContent = info.name;
  document.getElementById("player-set-badge").textContent = isAr
    ? `المجموعة ${playerState.setNum} من ${playerState.totalSets}`
    : `Set ${playerState.setNum} of ${playerState.totalSets}`;

  const gifEl = document.getElementById("player-gif-img");
  gifEl.onerror = () => { gifEl.onerror = null; gifEl.src = `./gifs/${effId}.gif`; };
  gifEl.src = `./gifs/${effId}.gif`;

  const activeBox = document.getElementById("player-active-box");
  const restBox = document.getElementById("player-rest-box");

  if (!playerState.isResting) {
    activeBox.style.display = "block";
    restBox.style.display = "none";
    document.getElementById("player-target-reps").textContent = `${isAr ? "المطلوب:" : "Target:"} ${w.reps[lang]}`;
    document.getElementById("player-reps-lbl").textContent = isAr ? "العدّات المنجزة" : "Reps Done";
    document.getElementById("player-wt-lbl").textContent = isAr ? "وزن الشنطة (كجم)" : "Weight (kg)";

    const prev = state.exerciseLogs[effId];
    document.getElementById("player-reps-in").value = prev ? Number(prev.reps) + 1 : 12;
    document.getElementById("player-wt-in").value = prev ? prev.weight : 0;
    document.getElementById("player-finish-set-btn").textContent = isAr
      ? "✅ خلصت المجموعة — ابدأ الراحة"
      : "✅ Finish Set — Start Rest";

    if (announce) {
      const introLine = isAr
        ? `يلا يا وحش! ${info.name}، المجموعة ${playerState.setNum} من ${playerState.totalSets}. ${info.tip}`
        : `Let's go beast! ${info.name}, set ${playerState.setNum} of ${playerState.totalSets}. ${info.tip}`;
      speakCoach(introLine, true);
    }
  } else {
    activeBox.style.display = "none";
    restBox.style.display = "block";
    document.getElementById("player-rest-title").textContent = isAr ? "⏱️ وقت الراحة — استعد للمجموعة الجاية" : "⏱️ Rest Time — Get Ready";
    document.getElementById("player-rest-timer").textContent = formatTime(playerState.restLeft);
    document.getElementById("player-rest-skip").textContent = isAr ? "⏭️ تخطي الراحة" : "⏭️ Skip Rest";
  }
}

function advancePlayerAfterRest() {
  if (playerState.restInterval) {
    clearInterval(playerState.restInterval);
    playerState.restInterval = null;
  }
  playerState.isResting = false;
  const dayData = DAYS[state.currentDay - 1];

  if (playerState.setNum < playerState.totalSets) {
    playerState.setNum++;
    renderLivePlayer(true);
    startActiveSetHypeLoop();
    return;
  }

  const store = getDayStore(state.currentDay);
  store.workouts[playerState.exIdx] = true;
  saveState();

  if (playerState.exIdx + 1 < dayData.workouts.length) {
    playerState.exIdx++;
    playerState.setNum = 1;
    playerState.totalSets = parseSetsCount(dayData.workouts[playerState.exIdx].sets.en);
    renderLivePlayer(true);
    startActiveSetHypeLoop();
  } else {
    speakCoach(
      state.lang === "ar"
        ? "عاش يا بطل! خلصت كل تمارين النهاردة بنجاح! فخور بيك!"
        : "Champion! You crushed every single exercise today!",
      true
    );
    closeLivePlayer();
    launchConfetti();
  }
}

function startPlayerRest(seconds) {
  if (playerState.restInterval) clearInterval(playerState.restInterval);
  if (playerState.hypeInterval) clearInterval(playerState.hypeInterval);
  playerState.isResting = true;
  playerState.restLeft = seconds;
  renderLivePlayer(false);

  const praise = pickCoachQuote("setDone");
  speakCoach(praise, true);

  playerState.restInterval = setInterval(() => {
    playerState.restLeft--;
    document.getElementById("player-rest-timer").textContent = formatTime(Math.max(0, playerState.restLeft));
    if (playerState.restLeft === 3) {
      speakCoach(state.lang === "ar" ? "استعد يا وحش.. تلاتة.. اتنين.. واحد.. انطلق!" : "Get ready beast.. three.. two.. one.. go!", true);
    }
    if (playerState.restLeft > 0 && playerState.restLeft <= 3) playBeep(520, 0.08);
    if (playerState.restLeft <= 0) {
      playBeep(880, 0.25);
      if (navigator.vibrate) navigator.vibrate([250, 100, 250]);
      advancePlayerAfterRest();
    }
  }, 1000);
}

/* ==================== SCHEDULE & NOTIFICATIONS ==================== */
function parseTimeToMins(tStr) {
  const [h, m] = (tStr || "18:00").split(":").map(Number);
  return (h || 0) * 60 + (m || 0);
}

function updateScheduleBanner() {
  const st = state.startTime || "18:00";
  const et = state.endTime || "19:00";
  document.getElementById("schedule-window-txt").textContent = t("schedWindow", { s: st, e: et });

  const now = new Date();
  const nowMins = now.getHours() * 60 + now.getMinutes();
  const startMins = parseTimeToMins(st);
  const endMins = parseTimeToMins(et);

  const cdEl = document.getElementById("schedule-countdown");
  if (nowMins >= startMins && nowMins <= endMins) {
    cdEl.textContent = t("schedNow");
  } else if (nowMins < startMins) {
    const diff = startMins - nowMins;
    const h = Math.floor(diff / 60);
    const m = diff % 60;
    cdEl.textContent = h > 0 ? t("schedLeftH", { h, m }) : t("schedLeftM", { m });
  } else {
    cdEl.textContent = t("schedTomorrow", { s: st });
  }
}

function sendAppNotification(title, body) {
  if (!("Notification" in window) || Notification.permission !== "granted") return;
  if (navigator.serviceWorker && navigator.serviceWorker.controller) {
    navigator.serviceWorker.ready.then(reg => {
      reg.showNotification(title, { body, icon: "./icon-192.png", badge: "./icon-192.png", vibrate: [200, 100, 200] });
    });
  } else {
    new Notification(title, { body, icon: "./icon-192.png" });
  }
}

setInterval(() => {
  updateScheduleBanner();
  if (!state.notifEnabled) return;
  const now = new Date();
  const todayKey = now.toISOString().slice(0, 10);
  const hhmm = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
  if (hhmm === state.startTime && state.lastNotifiedDate !== todayKey) {
    state.lastNotifiedDate = todayKey;
    saveState();
    const d = DAYS[state.currentDay - 1];
    sendAppNotification(
      state.lang === "ar" ? `🔥 حان وقت التمرين! (اليوم ${d.day})` : `🔥 Workout Time! (Day ${d.day})`,
      d.title[state.lang]
    );
  }
}, 30000);

function downloadCalendarAlarm() {
  const st = (state.startTime || "18:00").split(":");
  const et = (state.endTime || "19:00").split(":");
  const now = new Date();
  const pad = n => String(n).padStart(2, "0");
  const ymd = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}`;
  const ics = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//HomeBeast90Pro//WorkoutAlarm//EN",
    "BEGIN:VEVENT",
    `DTSTART:${ymd}T${st[0]}${st[1]}00`,
    `DTEND:${ymd}T${et[0]}${et[1]}00`,
    "RRULE:FREQ=DAILY;COUNT=90",
    "SUMMARY:💪 Home Beast 90 Pro — Workout Time",
    "DESCRIPTION:Open Home Beast 90 Pro and crush today's workout!",
    "BEGIN:VALARM",
    "TRIGGER:-PT10M",
    "ACTION:DISPLAY",
    "DESCRIPTION:10 minutes until your daily workout!",
    "END:VALARM",
    "END:VEVENT",
    "END:VCALENDAR"
  ].join("\r\n");

  const blob = new Blob([ics], { type: "text/calendar;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "HomeBeast90Pro_Alarm.ics";
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/* ==================== TIMER & AUDIO ==================== */
let timerTotal = 60, timerLeft = 60, timerInterval = null;

function formatTime(sec) {
  return `${String(Math.floor(sec / 60)).padStart(2, "0")}:${String(sec % 60).padStart(2, "0")}`;
}

function updateTimerUI() {
  document.getElementById("timer-display").textContent = formatTime(timerLeft);
  document.getElementById("timer-toggle-btn").textContent = timerInterval ? t("timerPause") : t("timerStart");
  if (!timerInterval && timerLeft === timerTotal) {
    document.getElementById("timer-status").textContent = t("timerIdle");
  }
}

function stopTimerInterval() {
  if (timerInterval) { clearInterval(timerInterval); timerInterval = null; }
}

function setTimer(sec) {
  stopTimerInterval();
  timerTotal = sec;
  timerLeft = sec;
  document.getElementById("timer-status").textContent = `${sec} ${t("sec")}`;
  updateTimerUI();
}

function toggleTimer() {
  if (timerInterval) {
    stopTimerInterval();
    document.getElementById("timer-status").textContent = t("timerPaused");
    updateTimerUI();
    return;
  }
  if (timerLeft <= 0) timerLeft = timerTotal;
  document.getElementById("timer-status").textContent = t("timerRunning");
  timerInterval = setInterval(() => {
    timerLeft--;
    updateTimerUI();
    if (timerLeft > 0 && timerLeft <= 3) playBeep(520, 0.08);
    if (timerLeft <= 0) {
      stopTimerInterval();
      document.getElementById("timer-status").textContent = t("timerDone");
      playBeep(880, 0.22);
      setTimeout(() => playBeep(1046, 0.35), 240);
      speakCoach(state.lang === "ar" ? "انتهى الوقت يا وحش، ابدأ المجموعة!" : "Time is up beast! Start your set!");
      if (navigator.vibrate) navigator.vibrate([250, 100, 250]);
      updateTimerUI();
    }
  }, 1000);
  updateTimerUI();
}

function playBeep(freq, dur) {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(0.2, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + dur);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + dur);
  } catch (e) {}
}

function launchConfetti() {
  const canvas = document.getElementById("confetti-canvas");
  const ctx = canvas.getContext("2d");
  canvas.width = window.innerWidth;
  canvas.height = window.innerHeight;
  const colors = ["#22C55E", "#FDE047", "#38BDF8", "#FF4D6D", "#A855F7", "#F59E0B"];
  const pieces = Array.from({ length: 90 }, () => ({
    x: Math.random() * canvas.width,
    y: -20 - Math.random() * 200,
    w: 7 + Math.random() * 6,
    h: 10 + Math.random() * 8,
    vy: 3 + Math.random() * 5,
    vx: (Math.random() - 0.5) * 4,
    rot: Math.random() * Math.PI,
    color: colors[Math.floor(Math.random() * colors.length)]
  }));
  let frames = 0;
  function tick() {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    pieces.forEach(p => {
      p.x += p.vx; p.y += p.vy; p.rot += 0.1;
      ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.rot);
      ctx.fillStyle = p.color; ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
      ctx.restore();
    });
    if (++frames < 130) requestAnimationFrame(tick);
    else ctx.clearRect(0, 0, canvas.width, canvas.height);
  }
  tick();
}

/* ==================== TABS & NAVIGATION ==================== */
function switchTab(tabName) {
  document.querySelectorAll(".tab-view").forEach(v => v.classList.remove("active"));
  document.getElementById("tab-" + tabName).classList.add("active");
  document.querySelectorAll(".bnav-btn").forEach(b => {
    b.classList.toggle("active", b.dataset.tab === tabName);
  });
  if (tabName === "plan") { renderPlanGrid(); renderBadges(); renderProgressLogs(); }
  if (tabName === "library") renderLibrary();
  if (tabName === "nutrition") renderNutrition();
  if (tabName === "settings") {
    updateProfileUI();
    document.getElementById("start-time-input").value = state.startTime || "18:00";
    document.getElementById("end-time-input").value = state.endTime || "19:00";
  }
  window.scrollTo({ top: 0, behavior: "instant" });
}

/* ==================== EVENT LISTENERS ==================== */
document.getElementById("auth-lang-btn").addEventListener("click", toggleLanguage);
document.getElementById("app-lang-btn").addEventListener("click", toggleLanguage);
document.getElementById("voice-toggle-btn").addEventListener("click", () => {
  state.voiceOn = !state.voiceOn;
  saveState();
  document.getElementById("voice-toggle-btn").textContent = state.voiceOn ? "🔊" : "🔇";
  if (state.voiceOn) speakCoach(state.lang === "ar" ? "صوت المدرب شغّال! يلا نكسر الدنيا!" : "Voice coach enabled! Let's crush it!");
});

document.getElementById("tab-btn-login").addEventListener("click", () => setAuthMode("login"));
document.getElementById("tab-btn-signup").addEventListener("click", () => setAuthMode("signup"));

document.getElementById("google-login-btn").addEventListener("click", async () => {
  clearAuthError();
  try { await loginWithGoogle(); }
  catch (err) { showAuthError(formatFirebaseError(err, state.lang)); }
});

document.getElementById("auth-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  clearAuthError();
  const name = document.getElementById("auth-name").value.trim();
  const email = document.getElementById("auth-email").value.trim();
  const pass = document.getElementById("auth-pass").value;
  try {
    if (authMode === "signup") await registerWithEmail(name, email, pass);
    else await loginWithEmail(email, pass);
  } catch (err) {
    showAuthError(formatFirebaseError(err, state.lang));
  }
});

document.getElementById("forgot-pass-btn").addEventListener("click", async () => {
  const email = document.getElementById("auth-email").value.trim();
  if (!email) {
    showAuthError(state.lang === "ar" ? "اكتب بريدك الإلكتروني في الخانة الأول وبعدها اضغط نسيت كلمة المرور." : "Enter your email above first, then click Forgot Password.");
    return;
  }
  try {
    await resetUserPassword(email);
    alert(state.lang === "ar" ? "✅ تم إرسال رابط استعادة كلمة المرور لبريدك!" : "✅ Password reset link sent to your email!");
  } catch (err) {
    showAuthError(formatFirebaseError(err, state.lang));
  }
});

document.getElementById("guest-mode-btn").addEventListener("click", () => { isGuestMode = true; showAppShell(); });
document.getElementById("guest-login-cta").addEventListener("click", () => { isGuestMode = false; showAuthScreen(); });
document.getElementById("signout-btn").addEventListener("click", async () => {
  await logoutUser();
  currentUser = null;
  isGuestMode = false;
  showAuthScreen();
});

// Day navigation, Energy Check-in & Live Player
document.getElementById("prev-day-btn").addEventListener("click", () => {
  if (state.currentDay > 1) { state.currentDay--; saveState(); renderToday(); window.scrollTo({ top: 0, behavior: "smooth" }); }
});
document.getElementById("next-day-btn").addEventListener("click", () => {
  if (state.currentDay < 90) { state.currentDay++; saveState(); renderToday(); window.scrollTo({ top: 0, behavior: "smooth" }); }
});

document.querySelectorAll(".en-btn[data-energy]").forEach(btn => {
  btn.addEventListener("click", () => {
    state.dayEnergy[state.currentDay] = btn.dataset.energy;
    saveState();
    renderToday();
  });
});

document.getElementById("start-live-workout-btn").addEventListener("click", openLivePlayer);
document.getElementById("player-close-btn").addEventListener("click", closeLivePlayer);
document.getElementById("player-hype-btn").addEventListener("click", () => {
  speakCoach(pickCoachQuote("hype"), true);
});
document.getElementById("player-finish-set-btn").addEventListener("click", () => {
  const dayData = DAYS[state.currentDay - 1];
  const w = dayData.workouts[playerState.exIdx];
  const effId = getEffectiveExerciseId(state.currentDay, playerState.exIdx, w.id);
  const reps = Number(document.getElementById("player-reps-in").value) || 12;
  const wt = Number(document.getElementById("player-wt-in").value) || 0;
  state.exerciseLogs[effId] = { reps, weight: wt, date: new Date().toISOString().slice(0, 10) };
  saveState(true);
  const ex = EXERCISES[effId];
  startPlayerRest(ex.timerSec || 60);
});
document.getElementById("player-rest-minus").addEventListener("click", () => {
  playerState.restLeft = Math.max(3, playerState.restLeft - 10);
  document.getElementById("player-rest-timer").textContent = formatTime(playerState.restLeft);
});
document.getElementById("player-rest-plus").addEventListener("click", () => {
  playerState.restLeft += 15;
  document.getElementById("player-rest-timer").textContent = formatTime(playerState.restLeft);
});
document.getElementById("player-rest-skip").addEventListener("click", advancePlayerAfterRest);

// Workout List Event Delegation
document.getElementById("workout-list").addEventListener("click", (e) => {
  const chk = e.target.closest(".check-btn[data-widx]");
  if (chk) {
    const idx = Number(chk.dataset.widx);
    const store = getDayStore(state.currentDay);
    store.workouts[idx] = !store.workouts[idx];
    saveState();
    renderToday();
    return;
  }
  const how = e.target.closest("[data-howto]");
  if (how) {
    const panel = document.getElementById(how.dataset.howto);
    if (panel) panel.classList.toggle("open");
    return;
  }
  const perf = e.target.closest("[data-perf]");
  if (perf) {
    const panel = document.getElementById(perf.dataset.perf);
    if (panel) panel.classList.toggle("open");
    return;
  }
  const swapBtn = e.target.closest("[data-swapidx]");
  if (swapBtn) {
    const idx = Number(swapBtn.dataset.swapidx);
    const curId = swapBtn.dataset.curid;
    const altId = EXERCISES[curId]?.alt;
    if (altId && EXERCISES[altId]) {
      state.exerciseSwaps[`${state.currentDay}_${idx}`] = altId;
      saveState(true);
      renderToday();
    }
    return;
  }
  const saveP = e.target.closest("[data-saveperf]");
  if (saveP) {
    const exId = saveP.dataset.saveperf;
    const pidx = saveP.dataset.pidx;
    const reps = Number(document.getElementById(`in-reps-${pidx}`).value) || 10;
    const wt = Number(document.getElementById(`in-wt-${pidx}`).value) || 0;
    state.exerciseLogs[exId] = { reps, weight: wt, date: new Date().toISOString().slice(0, 10) };
    saveState(true);
    renderToday();
    return;
  }
  const qt = e.target.closest("[data-qtimer]");
  if (qt) {
    setTimer(Number(qt.dataset.qtimer));
    document.getElementById("timer-status").textContent = qt.dataset.qlabel;
    toggleTimer();
    window.scrollTo({ top: 180, behavior: "smooth" });
  }
});

// Food Swaps Toggle & Meal List
document.getElementById("toggle-today-swaps").addEventListener("click", () => {
  const box = document.getElementById("today-swaps-box");
  box.style.display = box.style.display === "none" ? "block" : "none";
});

document.getElementById("today-meals-list").addEventListener("click", (e) => {
  const chk = e.target.closest(".check-btn[data-mid]");
  if (chk) {
    const store = getDayStore(state.currentDay);
    store.meals[chk.dataset.mid] = !store.meals[chk.dataset.mid];
    saveState();
    renderToday();
  }
});

// Sleep & Complete Day
document.getElementById("sleep-check-btn").addEventListener("click", () => {
  const store = getDayStore(state.currentDay);
  store.sleep = !store.sleep;
  saveState();
  renderToday();
});

document.getElementById("complete-day-btn").addEventListener("click", () => {
  const d = state.currentDay;
  const nowDone = !state.completedDays[d];
  state.completedDays[d] = nowDone;
  saveState(true);
  renderToday();
  renderPlanGrid();
  renderBadges();

  if (nowDone) {
    launchConfetti();
    playBeep(523, 0.14);
    setTimeout(() => playBeep(659, 0.14), 150);
    setTimeout(() => playBeep(784, 0.28), 300);
    speakCoach(state.lang === "ar" ? `ألف مبروك يا وحش! خلصت اليوم ${d} بنجاح!` : `Awesome job! Day ${d} completed!`);

    const nextDay = d < 90 ? d + 1 : 90;
    const nextData = DAYS[nextDay - 1];
    const isAr = state.lang === "ar";
    document.getElementById("win-title").textContent = d === 90
      ? (isAr ? "👑 ألف مبروك! ختمت تحدي الـ 90 يوم!" : "👑 Legend! You Finished All 90 Days!")
      : (isAr ? `🔥 عاش يا وحش! خلصت اليوم ${d}!` : `🔥 Beast Mode! Day ${d} Completed!`);
    document.getElementById("win-text").innerHTML = d === 90
      ? (isAr ? "تقدمك اتحفظ على حسابك السحابي. قارن نتيجتك باليوم الأول!" : "Your achievement is synced to the cloud. Compare Day 1 vs Day 90!")
      : (isAr
          ? `تقدمك اتحفظ بنجاح! ميعادك بكرة الساعة <strong>${state.startTime}</strong> في <strong>اليوم ${nextDay}: ${nextData.title.ar}</strong>.`
          : `Progress synced! Next session tomorrow at <strong>${state.startTime}</strong>: <strong>Day ${nextDay} — ${nextData.title.en}</strong>.`);
    document.getElementById("win-modal").classList.add("open");
  }
});

document.getElementById("win-close-btn").addEventListener("click", () => document.getElementById("win-modal").classList.remove("open"));
document.getElementById("win-next-btn").addEventListener("click", () => {
  document.getElementById("win-modal").classList.remove("open");
  if (state.currentDay < 90) { state.currentDay++; saveState(); renderToday(); window.scrollTo({ top: 0, behavior: "smooth" }); }
});

// Timer Buttons
document.querySelectorAll(".t-btn[data-sec]").forEach(btn => {
  btn.addEventListener("click", () => setTimer(Number(btn.dataset.sec)));
});
document.getElementById("timer-toggle-btn").addEventListener("click", toggleTimer);
document.getElementById("timer-reset-btn").addEventListener("click", () => { stopTimerInterval(); timerLeft = timerTotal; updateTimerUI(); });

// Plan Month Tabs & Progress Log
document.querySelectorAll(".phase-btn[data-month]").forEach(btn => {
  btn.addEventListener("click", () => {
    planMonth = Number(btn.dataset.month);
    document.querySelectorAll(".phase-btn").forEach(b => b.classList.remove("active"));
    btn.classList.add("active");
    renderPlanGrid();
  });
});

document.getElementById("save-log-btn").addEventListener("click", () => {
  const w = document.getElementById("log-weight").value;
  const waist = document.getElementById("log-waist").value;
  if (!w && !waist) return;
  if (w && Number(w) >= 40 && Number(w) <= 180) state.weight = Number(w);
  if (waist && Number(waist) >= 55 && Number(waist) <= 160) state.waist = Number(waist);
  state.progressLogs.unshift({
    day: state.currentDay,
    date: new Date().toLocaleDateString(state.lang === "ar" ? "ar-EG" : "en-US"),
    weight: w || "-",
    waist: waist || "-"
  });
  saveState(true);
  document.getElementById("log-weight").value = "";
  document.getElementById("log-waist").value = "";
  renderProgressLogs();
  renderNutrition();
  renderToday();
});

// Nutrition Controls
document.getElementById("mode-bulk-btn").addEventListener("click", () => { state.mode = "bulk"; saveState(); renderNutrition(); renderToday(); });
document.getElementById("mode-cut-btn").addEventListener("click", () => { state.mode = "cut"; saveState(); renderNutrition(); renderToday(); });
document.getElementById("mode-recomp-btn").addEventListener("click", () => { state.mode = "recomp"; saveState(); renderNutrition(); renderToday(); });

["weight-input", "height-input", "age-input", "waist-nut-input"].forEach(id => {
  document.getElementById(id).addEventListener("input", () => {
    const w = Number(document.getElementById("weight-input").value);
    const h = Number(document.getElementById("height-input").value);
    const a = Number(document.getElementById("age-input").value);
    const ws = Number(document.getElementById("waist-nut-input").value);
    if (w >= 40 && w <= 180) state.weight = w;
    if (h >= 130 && h <= 220) state.height = h;
    if (a >= 15 && a <= 75) state.age = a;
    if (ws >= 55 && ws <= 160) state.waist = ws;
    saveState();
    renderNutrition();
    renderToday();
  });
});

// Settings & Alarms
document.getElementById("save-sched-btn").addEventListener("click", () => {
  state.startTime = document.getElementById("start-time-input").value || "18:00";
  state.endTime = document.getElementById("end-time-input").value || "19:00";
  saveState(true);
  updateScheduleBanner();
  alert(state.lang === "ar" ? `✅ تم حفظ ميعادك اليومي (${state.startTime} ← ${state.endTime})` : `✅ Daily schedule saved (${state.startTime} → ${state.endTime})`);
});

document.getElementById("enable-notif-btn").addEventListener("click", async () => {
  if (!("Notification" in window)) {
    alert(state.lang === "ar" ? "استخدم زرار تقويم الموبايل تحت للتنبيه المضمون!" : "Use the Phone Calendar Alarm button below!");
    return;
  }
  const perm = await Notification.requestPermission();
  if (perm === "granted") {
    state.notifEnabled = true;
    saveState();
    sendAppNotification("🔥 Home Beast 90 Pro", state.lang === "ar" ? `الإشعارات شغالة! ميعادك ${state.startTime}` : `Notifications active! Window: ${state.startTime}`);
  }
});

document.getElementById("download-ics-btn").addEventListener("click", downloadCalendarAlarm);

document.getElementById("backup-btn").addEventListener("click", () => {
  const blob = new Blob([JSON.stringify(state, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "HomeBeast90Pro_V5_Backup.json";
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});

document.getElementById("reset-btn").addEventListener("click", () => {
  const ok = confirm(state.lang === "ar" ? "متأكد إنك عايز تمسح تقدمك وتبدأ من اليوم 1؟" : "Reset all progress back to Day 1?");
  if (!ok) return;
  const keepLang = state.lang;
  state = { ...defaultState(), lang: keepLang };
  saveState(true);
  renderAll();
});

// Bottom Navigation
document.querySelectorAll(".bnav-btn[data-tab]").forEach(btn => {
  btn.addEventListener("click", () => switchTab(btn.dataset.tab));
});

// PWA Install & Service Worker
if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => navigator.serviceWorker.register("./sw.js").catch(() => {}));
}

window.addEventListener("beforeinstallprompt", (e) => {
  e.preventDefault();
  deferredInstallPrompt = e;
  document.getElementById("install-banner").style.display = "block";
});

document.getElementById("install-banner").addEventListener("click", () => {
  if (!deferredInstallPrompt) return;
  deferredInstallPrompt.prompt();
  deferredInstallPrompt.userChoice.finally(() => {
    deferredInstallPrompt = null;
    document.getElementById("install-banner").style.display = "none";
  });
});

/* ==================== BOOTSTRAP FIREBASE AUTH ==================== */
applyLanguage();
checkGoogleRedirect();

subscribeAuth(async (user) => {
  currentUser = user;
  if (user) {
    isGuestMode = false;
    const cloudState = await loadCloudUserState(user.uid);
    if (cloudState) {
      state = { ...defaultState(), ...cloudState };
      try { localStorage.setItem(LOCAL_KEY, JSON.stringify(state)); } catch (e) {}
    } else {
      saveState(true);
    }
    applyLanguage();
    showAppShell();
  } else if (!isGuestMode) {
    showAuthScreen();
  }
});

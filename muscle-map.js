// Interactive Anatomical Muscle Map (Front & Back SVG)
export const MUSCLE_LABELS = {
  chest:      { ar: "الصدر", en: "Chest" },
  shoulders:  { ar: "الأكتاف", en: "Shoulders" },
  biceps:     { ar: "البايسبس", en: "Biceps" },
  triceps:    { ar: "الترايسبس", en: "Triceps" },
  forearms:   { ar: "الساعد", en: "Forearms" },
  abs:        { ar: "البطن", en: "Abs" },
  obliques:   { ar: "الأجناب", en: "Obliques" },
  quads:      { ar: "الفخذ الأمامي", en: "Quads" },
  hamstrings: { ar: "الفخذ الخلفي", en: "Hamstrings" },
  glutes:     { ar: "المؤخرة", en: "Glutes" },
  calves:     { ar: "السمانة", en: "Calves" },
  lats:       { ar: "المجنص (الظهر)", en: "Lats" },
  upper_back: { ar: "أعلى الظهر", en: "Upper Back" },
  lower_back: { ar: "أسفل الظهر", en: "Lower Back" },
  full_body:  { ar: "الجسم بالكامل", en: "Full Body" }
};

function getFill(muscleId, primary, secondary) {
  if (primary.includes("full_body") || primary.includes(muscleId)) {
    return 'fill="#FF3B5C" stroke="#FFE4E8" stroke-width="1.2" class="muscle-active-primary"';
  }
  if (secondary.includes("full_body") || secondary.includes(muscleId)) {
    return 'fill="#F59E0B" stroke="#FEF3C7" stroke-width="1" class="muscle-active-secondary"';
  }
  return 'fill="#24324A" stroke="#334155" stroke-width="0.9"';
}

export function renderMuscleMap(primary = [], secondary = [], lang = "ar") {
  const isAr = lang === "ar";
  const frontLbl = isAr ? "أمامي (Front)" : "Front View";
  const backLbl  = isAr ? "خلفي (Back)" : "Back View";
  const priLbl   = isAr ? "عضلة أساسية" : "Primary";
  const secLbl   = isAr ? "عضلة مساعدة" : "Secondary";

  const tags = [
    ...primary.map(m => `<span class="m-pill pri">🔥 ${MUSCLE_LABELS[m]?.[lang] || m}</span>`),
    ...secondary.map(m => `<span class="m-pill sec">⚡ ${MUSCLE_LABELS[m]?.[lang] || m}</span>`)
  ].join("");

  return `
  <div class="muscle-map-box">
    <div class="muscle-svgs">
      <!-- FRONT BODY -->
      <div class="body-col">
        <div class="body-lbl">${frontLbl}</div>
        <svg viewBox="0 0 140 260" class="anatomy-svg" aria-label="${frontLbl}">
          <!-- Head & Neck -->
          <circle cx="70" cy="24" r="14" fill="#1E293B" stroke="#475569" stroke-width="1.3"/>
          <rect x="63" y="38" width="14" height="11" rx="4" fill="#1E293B" stroke="#475569" stroke-width="1"/>
          <!-- Torso Base -->
          <path d="M44,50 Q70,45 96,50 L91,126 Q70,132 49,126 Z" fill="#162033" stroke="#334155" stroke-width="1"/>
          <!-- Shoulders (Front Delts) -->
          <ellipse cx="38" cy="60" rx="11" ry="13" ${getFill("shoulders", primary, secondary)}/>
          <ellipse cx="102" cy="60" rx="11" ry="13" ${getFill("shoulders", primary, secondary)}/>
          <!-- Chest (Pecs) -->
          <path d="M47,54 Q58,51 69,56 L69,78 Q56,82 47,74 Z" ${getFill("chest", primary, secondary)}/>
          <path d="M93,54 Q82,51 71,56 L71,78 Q84,82 93,74 Z" ${getFill("chest", primary, secondary)}/>
          <!-- Biceps -->
          <rect x="27" y="72" width="12" height="28" rx="6" ${getFill("biceps", primary, secondary)}/>
          <rect x="101" y="72" width="12" height="28" rx="6" ${getFill("biceps", primary, secondary)}/>
          <!-- Forearms -->
          <rect x="24" y="102" width="11" height="32" rx="5" ${getFill("forearms", primary, secondary)}/>
          <rect x="105" y="102" width="11" height="32" rx="5" ${getFill("forearms", primary, secondary)}/>
          <!-- Abs (6-pack blocks) -->
          <rect x="59" y="81" width="10" height="11" rx="3" ${getFill("abs", primary, secondary)}/>
          <rect x="71" y="81" width="10" height="11" rx="3" ${getFill("abs", primary, secondary)}/>
          <rect x="59" y="94" width="10" height="11" rx="3" ${getFill("abs", primary, secondary)}/>
          <rect x="71" y="94" width="10" height="11" rx="3" ${getFill("abs", primary, secondary)}/>
          <rect x="60" y="107" width="9" height="14" rx="3" ${getFill("abs", primary, secondary)}/>
          <rect x="71" y="107" width="9" height="14" rx="3" ${getFill("abs", primary, secondary)}/>
          <!-- Obliques -->
          <path d="M49,80 L57,82 L57,118 L50,115 Z" ${getFill("obliques", primary, secondary)}/>
          <path d="M91,80 L83,82 L83,118 L90,115 Z" ${getFill("obliques", primary, secondary)}/>
          <!-- Quads -->
          <path d="M49,130 L68,132 L65,186 L50,184 Z" ${getFill("quads", primary, secondary)}/>
          <path d="M91,130 L72,132 L75,186 L90,184 Z" ${getFill("quads", primary, secondary)}/>
          <!-- Knees & Calves (Front Shins) -->
          <ellipse cx="57" cy="193" rx="7" ry="6" fill="#1E293B" stroke="#334155"/>
          <ellipse cx="83" cy="193" rx="7" ry="6" fill="#1E293B" stroke="#334155"/>
          <path d="M51,200 L63,200 L60,242 L53,242 Z" ${getFill("calves", primary, secondary)}/>
          <path d="M89,200 L77,200 L80,242 L87,242 Z" ${getFill("calves", primary, secondary)}/>
        </svg>
      </div>

      <!-- BACK BODY -->
      <div class="body-col">
        <div class="body-lbl">${backLbl}</div>
        <svg viewBox="0 0 140 260" class="anatomy-svg" aria-label="${backLbl}">
          <!-- Head & Neck -->
          <circle cx="70" cy="24" r="14" fill="#1E293B" stroke="#475569" stroke-width="1.3"/>
          <rect x="63" y="38" width="14" height="11" rx="4" fill="#1E293B" stroke="#475569" stroke-width="1"/>
          <!-- Back Torso Base -->
          <path d="M44,50 Q70,45 96,50 L91,126 Q70,132 49,126 Z" fill="#162033" stroke="#334155" stroke-width="1"/>
          <!-- Upper Back / Traps -->
          <path d="M54,48 L70,45 L86,48 L80,76 L70,84 L60,76 Z" ${getFill("upper_back", primary, secondary)}/>
          <!-- Rear Delts / Shoulders -->
          <ellipse cx="38" cy="60" rx="11" ry="13" ${getFill("shoulders", primary, secondary)}/>
          <ellipse cx="102" cy="60" rx="11" ry="13" ${getFill("shoulders", primary, secondary)}/>
          <!-- Lats -->
          <path d="M47,66 L60,78 L58,106 L49,96 Z" ${getFill("lats", primary, secondary)}/>
          <path d="M93,66 L80,78 L82,106 L91,96 Z" ${getFill("lats", primary, secondary)}/>
          <!-- Lower Back -->
          <path d="M59,98 L81,98 L79,122 L61,122 Z" ${getFill("lower_back", primary, secondary)}/>
          <!-- Triceps -->
          <rect x="27" y="72" width="12" height="28" rx="6" ${getFill("triceps", primary, secondary)}/>
          <rect x="101" y="72" width="12" height="28" rx="6" ${getFill("triceps", primary, secondary)}/>
          <!-- Forearms -->
          <rect x="24" y="102" width="11" height="32" rx="5" ${getFill("forearms", primary, secondary)}/>
          <rect x="105" y="102" width="11" height="32" rx="5" ${getFill("forearms", primary, secondary)}/>
          <!-- Glutes -->
          <path d="M48,125 Q59,122 69,128 L68,148 Q56,152 48,144 Z" ${getFill("glutes", primary, secondary)}/>
          <path d="M92,125 Q81,122 71,128 L72,148 Q84,152 92,144 Z" ${getFill("glutes", primary, secondary)}/>
          <!-- Hamstrings -->
          <path d="M50,150 L68,150 L65,190 L51,190 Z" ${getFill("hamstrings", primary, secondary)}/>
          <path d="M90,150 L72,150 L75,190 L89,190 Z" ${getFill("hamstrings", primary, secondary)}/>
          <!-- Calves -->
          <path d="M50,198 Q57,194 64,200 L61,242 L53,242 Z" ${getFill("calves", primary, secondary)}/>
          <path d="M90,198 Q83,194 76,200 L79,242 L87,242 Z" ${getFill("calves", primary, secondary)}/>
        </svg>
      </div>
    </div>
    <div class="muscle-legend">
      <span><i class="dot-pri"></i> ${priLbl}</span>
      <span><i class="dot-sec"></i> ${secLbl}</span>
    </div>
    <div class="muscle-pills">${tags}</div>
  </div>`;
}

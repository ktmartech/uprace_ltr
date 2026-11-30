/* ==========================================================================
   CLB RACE — Interactive Responsive Mockup Application
   Covers full specification in /docs (01..11) + UpRace UI Layout Reference
   Zero Emojis — 100% Crisp Inline SVG Primitives
   ========================================================================== */

(function () {
  'use strict';

  /* ── 1. SVG Icon Primitives (Zero Emojis) ─────────────────────────────── */
  const ICONS = {
    run: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M13 4a1 1 0 1 0 2 0 1 1 0 0 0-2 0"/><path d="M7 21l3-4"/><path d="M16 21l-2-4-3-3 1-6"/><path d="M6 12l2-3 4-1 3 3 3 1"/></svg>`,
    swim: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2 18c.6.5 1.2 1 2.5 1 2.5 0 2.5-2 5-2 2.6 0 2.4 2 5 2 2.5 0 2.5-2 5-2 1.3 0 1.9.5 2.5 1"/><path d="M2 22c.6.5 1.2 1 2.5 1 2.5 0 2.5-2 5-2 2.6 0 2.4 2 5 2 2.5 0 2.5-2 5-2 1.3 0 1.9.5 2.5 1"/><path d="M9 13l4.5-4.5a2 2 0 0 0-2.8-2.8L7 9"/><circle cx="16" cy="7" r="1.5"/></svg>`,
    trail: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m8 3 4 8 5-5 5 15H2L8 3z"/></svg>`,
    calendar: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect width="18" height="18" x="3" y="4" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/></svg>`,
    users: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>`,
    user: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="8" r="4"/><path d="M20 21a8 8 0 0 0-16 0"/></svg>`,
    route: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="6" cy="19" r="3"/><path d="M9 19h8.5a3.5 3.5 0 0 0 0-7h-11a3.5 3.5 0 0 1 0-7H15"/><circle cx="18" cy="5" r="3"/></svg>`,
    clipboard: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect width="8" height="4" x="8" y="2" rx="1"/><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/><path d="M9 12h6M9 16h6"/></svg>`,
    gauge: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m12 14 4-4"/><path d="M3.34 19a10 10 0 1 1 17.32 0"/></svg>`,
    chart: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 3v18h18"/><path d="M7 16v-4M12 16V9M17 16V6"/></svg>`,
    share: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 8l5 5-5 5"/><path d="M20 13H9a5 5 0 0 0-5 5v1"/></svg>`,
    search: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></svg>`,
    chevronLeft: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m15 18-6-6 6-6"/></svg>`,
    chevronRight: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m9 18 6-6-6-6"/></svg>`,
    chevronDown: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg>`,
    arrowLeft: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m12 19-7-7 7-7"/><path d="M19 12H5"/></svg>`,
    arrowRight: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14"/><path d="m12 5 7 7-7 7"/></svg>`,
    refresh: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 0 1 15-6.7L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-15 6.7L3 16"/><path d="M3 21v-5h5"/></svg>`,
    check: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>`,
    ban: `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="m4.9 4.9 14.2 14.2"/></svg>`,
    shield: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10"/><path d="M12 8v4"/><path d="M12 16h.01"/></svg>`,
    trophy: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6"/><path d="M18 9h1.5a2.5 2.5 0 0 0 0-5H18"/><path d="M4 22h16"/><path d="M10 14.66V17c0 .55-.47.98-.97 1.21C7.85 18.75 7 20.24 7 22"/><path d="M14 14.66V17c0 .55.47.98.97 1.21C16.15 18.75 17 20.24 17 22"/><path d="M18 2H6v7a6 6 0 0 0 12 0V2Z"/></svg>`,
    external: `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/></svg>`,
    deltaUp: `<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="m18 15-6-6-6 6"/></svg>`,
    download: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" x2="12" y1="15" y2="3"/></svg>`,
    plus: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 5v14M5 12h14"/></svg>`,
    edit: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>`,
    sliders: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6"/></svg>`,
    eye: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/></svg>`,
    eyeOff: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9.9 4.2A10 10 0 0 1 12 5c6.5 0 10 7 10 7a17 17 0 0 1-3.2 4.2M6.6 6.6A17 17 0 0 0 2 12s3.5 7 10 7a9.7 9.7 0 0 0 5.4-1.6"/><path d="m2 2 20 20"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/></svg>`,
    copy: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect width="14" height="14" x="8" y="8" rx="2"/><path d="M4 16V6a2 2 0 0 1 2-2h10"/></svg>`,
    unlock: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect width="18" height="11" x="3" y="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 9.9-1"/></svg>`,
    stop: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><rect width="6" height="6" x="9" y="9" rx="1"/></svg>`,
    lock: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect width="18" height="11" x="3" y="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>`,
    bolt: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>`,
    strava: `<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><path d="M15.387 17.944l-2.089-4.116h-3.065L15.387 24l5.15-10.172h-3.066m-7.008-5.599l2.836 5.598h4.172L10.463 0l-7 13.828h4.169"/></svg>`
  };

  /* ── 2. Custom SVG Banner Artworks (Matching Reference Images) ────────── */
  function renderEventArtwork(theme, code) {
    if (theme === 'dlpc50') {
      return `<svg class="event-card-artwork" viewBox="0 0 400 225" preserveAspectRatio="xMidYMid slice" xmlns="http://www.w3.org/2000/svg">
        <defs>
          <linearGradient id="sky-${code}" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="#38bdf8"/>
            <stop offset="62%" stop-color="#bae6fd"/>
            <stop offset="100%" stop-color="#f0f9ff"/>
          </linearGradient>
        </defs>
        <rect width="400" height="225" fill="url(#sky-${code})"/>
        <path d="M0 185h28v-52h18v52h10v-74h24v74h12v-40h20v40h210v40H0z" fill="#0284c7" opacity="0.24"/>
        <path d="M290 185h16v-46h22v46h12v-64h26v64h34v40H290z" fill="#0369a1" opacity="0.22"/>
        <circle cx="200" cy="78" r="95" fill="#ffffff" opacity="0.22"/>
        <text x="200" y="68" text-anchor="middle" fill="#0c4a6e" font-family="Inter, sans-serif" font-size="13" font-weight="800" letter-spacing="1.2">GIẢI CHẠY BỘ TRỰC TUYẾN CLB</text>
        <text x="200" y="96" text-anchor="middle" fill="#1451f5" font-family="Inter, sans-serif" font-size="22" font-weight="900">50 NĂM ĐLPC</text>
        <text x="200" y="116" text-anchor="middle" fill="#0369a1" font-family="Inter, sans-serif" font-size="11" font-weight="700">VỮNG BƯỚC VÀ PHÁT TRIỂN · CHỦ NHẬT X2</text>
        <path d="M0 198 Q100 182 200 194 T400 188 L400 225 L0 225 Z" fill="#16a34a" opacity="0.82"/>
        <g fill="#0d3fd1">
          <circle cx="164" cy="152" r="7"/><path d="M156 196l5-24 9 10 4 14h-6l-3-10-4 10z"/>
          <circle cx="202" cy="142" r="8.5"/><path d="M192 196l6-32 12 12 6 20h-7l-4-13-6 13z"/>
          <circle cx="238" cy="154" r="6.5"/><path d="M231 196l5-22 8 9 4 13h-6l-3-9-4 9z"/>
        </g>
      </svg>`;
    }
    if (theme === 'swim') {
      return `<svg class="event-card-artwork" viewBox="0 0 400 225" preserveAspectRatio="xMidYMid slice" xmlns="http://www.w3.org/2000/svg">
        <defs><linearGradient id="sw-${code}" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#0a2e8f"/><stop offset="100%" stop-color="#0284c7"/></linearGradient></defs>
        <rect width="400" height="225" fill="url(#sw-${code})"/>
        <path d="M0 165 Q60 150 120 165 T240 165 T360 165 T420 165 L420 225 L0 225 Z" fill="#38bdf8" opacity="0.22"/>
        <text x="28" y="88" fill="#7dd3fc" font-family="Inter, sans-serif" font-size="10" font-weight="700">THỬ THÁCH ĐA MÔN CLB</text>
        <text x="28" y="116" fill="#ffffff" font-family="Inter, sans-serif" font-size="23" font-weight="900">SPORTSFEST</text>
        <text x="28" y="140" fill="#bae6fd" font-family="Inter, sans-serif" font-size="16" font-weight="700">ENDURANCE 2026</text>
        <circle cx="322" cy="112" r="46" fill="#ffffff" opacity="0.12"/>
        <circle cx="322" cy="112" r="32" fill="#38bdf8" opacity="0.25"/>
      </svg>`;
    }
    if (theme === 'cyber') {
      return `<svg class="event-card-artwork" viewBox="0 0 400 225" preserveAspectRatio="xMidYMid slice" xmlns="http://www.w3.org/2000/svg">
        <defs><linearGradient id="cy-${code}" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#071952"/><stop offset="65%" stop-color="#0d3fd1"/><stop offset="100%" stop-color="#1d4ed8"/></linearGradient></defs>
        <rect width="400" height="225" fill="url(#cy-${code})"/>
        <path d="M310 52l42 16v34c0 30-19 52-42 62-23-10-42-32-42-62V68l42-16z" fill="#2563eb" stroke="#93c5fd" stroke-width="2.5"/>
        <text x="28" y="86" fill="#fde047" font-family="Inter, sans-serif" font-size="17" font-weight="800">KẾT NỐI CỘNG ĐỒNG</text>
        <text x="28" y="110" fill="#ffffff" font-family="Inter, sans-serif" font-size="17" font-weight="800">BƯỚC CHÂN AN TOÀN SỐ</text>
        <text x="28" y="138" fill="#93c5fd" font-family="JetBrains Mono, monospace" font-size="11">CLB INVITATIONAL · 2026</text>
      </svg>`;
    }
    if (theme === 'run22') {
      return `<svg class="event-card-artwork" viewBox="0 0 400 225" preserveAspectRatio="xMidYMid slice" xmlns="http://www.w3.org/2000/svg">
        <defs><linearGradient id="r22-${code}" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#1451f5"/><stop offset="100%" stop-color="#60a5fa"/></linearGradient></defs>
        <rect width="400" height="225" fill="url(#r22-${code})"/>
        <path d="M220 225L330 0h70L290 225z" fill="#ffffff" opacity="0.12"/>
        <text x="26" y="82" fill="#ffffff" font-family="Inter, sans-serif" font-size="25" font-weight="900" font-style="italic">RUN YOUR 24</text>
        <text x="26" y="108" fill="#dbeafe" font-family="Inter, sans-serif" font-size="12" font-weight="600">TÍCH LUỸ 24 NGÀY · ĐỒNG ĐỘI BỨT PHÁ</text>
        <rect x="26" y="126" width="128" height="24" rx="12" fill="rgba(255,255,255,0.2)"/>
        <text x="90" y="142" text-anchor="middle" fill="#ffffff" font-family="JetBrains Mono, monospace" font-size="10" font-weight="700">10/10 - 02/11/2026</text>
      </svg>`;
    }
    if (theme === 'nsn23') {
      return `<svg class="event-card-artwork" viewBox="0 0 400 225" preserveAspectRatio="xMidYMid slice" xmlns="http://www.w3.org/2000/svg">
        <defs><linearGradient id="nsn-${code}" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#0f172a"/><stop offset="65%" stop-color="#1e3a8a"/><stop offset="100%" stop-color="#c2410c"/></linearGradient></defs>
        <rect width="400" height="225" fill="url(#nsn-${code})"/>
        <path d="M0 195L400 120v105H0z" fill="#f97316" opacity="0.22"/>
        <text x="26" y="88" fill="#fdba74" font-family="Inter, sans-serif" font-size="12" font-weight="700">CLB MARATHON MÙA ĐÔNG</text>
        <text x="26" y="116" fill="#ffffff" font-family="Inter, sans-serif" font-size="21" font-weight="900">CHẶNG NƯỚC RÚT Q4</text>
        <text x="26" y="140" fill="#cbd5e1" font-family="JetBrains Mono, monospace" font-size="11">23/11 - 15/12/2026</text>
      </svg>`;
    }
    /* Default Watermark Card (Matches clean UR placeholder cards in Image 4) */
    return `<svg class="event-card-artwork" viewBox="0 0 400 225" preserveAspectRatio="xMidYMid slice" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <linearGradient id="wm-${code}" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="#f1f6ff"/>
          <stop offset="100%" stop-color="#e4eeff"/>
        </linearGradient>
      </defs>
      <rect width="400" height="225" fill="url(#wm-${code})"/>
      <text x="200" y="140" text-anchor="middle" fill="#cdddf9" font-family="Inter, sans-serif" font-size="92" font-weight="900" font-style="italic" letter-spacing="-4">UR</text>
    </svg>`;
  }

  function renderHeroArtwork() {
    return `<svg width="100%" height="100%" viewBox="0 0 1440 260" preserveAspectRatio="xMidYMid slice" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <linearGradient id="heroSky" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#2994f2"/>
          <stop offset="65%" stop-color="#9bd7fb"/>
          <stop offset="100%" stop-color="#e0f2fe"/>
        </linearGradient>
      </defs>
      <rect width="1440" height="260" fill="url(#heroSky)"/>
      <path d="M980 210 Q1180 60 1440 20" stroke="#ffffff" stroke-width="2" fill="none" opacity="0.45"/>
      <path d="M1030 220 Q1220 90 1440 50" stroke="#ffffff" stroke-width="1.5" fill="none" opacity="0.3"/>
      <g fill="#0284c7" opacity="0.38">
        <rect x="70" y="95" width="44" height="145"/>
        <rect x="122" y="62" width="52" height="178"/>
        <rect x="184" y="114" width="38" height="126"/>
        <rect x="232" y="82" width="48" height="158"/>
        <rect x="290" y="128" width="40" height="112"/>
        <rect x="1160" y="102" width="48" height="138"/>
        <rect x="1220" y="74" width="56" height="166"/>
        <rect x="1288" y="118" width="42" height="122"/>
      </g>
      <g fill="#0d47d9">
        <circle cx="510" cy="144" r="11"/><path d="M495 230l10-66 22 22 8 44h-14l-6-28-9 28z"/>
        <circle cx="606" cy="116" r="14"/><path d="M586 230l14-88 28 26 12 62h-16l-8-40-12 40z"/>
        <circle cx="728" cy="88" r="18"/><path d="M700 230l18-112 38 36 14 76h-20l-10-52-18 52z"/>
        <circle cx="844" cy="122" r="13"/><path d="M826 230l12-80 25 24 10 56h-15l-7-36-11 36z"/>
        <circle cx="940" cy="148" r="11"/><path d="M926 230l10-62 20 20 8 42h-13l-6-26-8 26z"/>
      </g>
    </svg>`;
  }

  /* Verified Club Avatar Helper (Matches UR verified avatars in Image 1) */
  function renderAvatar(initials, sizeClass, accentBg) {
    const cls = sizeClass ? `av ${sizeClass}` : 'av';
    const style = accentBg ? `style="background:${accentBg.bg};color:${accentBg.fg};border-color:${accentBg.border}"` : '';
    return `<span class="${cls}" ${style}>${initials}</span>`;
  }

  /* ── 3. Application State & Realistic Vietnamese CLB Data ─────────────── */
  const STATE = {
    role: 'athlete',          // 'athlete' | 'guest' | 'blocked' | 'admin'
    page: 'event-detail',     // 'events' | 'event-detail' | 'admin'
    featuredOffset: 0,
    eventSearch: '',
    eventStatusFilter: 'all',

    selectedEventSlug: '50-nam-dlpc-2026',
    eventTab: 'boards',       // 'overview' | 'boards' | 'me'
    boardView: 'detail',      // 'list' (Image 5) | 'detail' (Image 1)
    selectedBoardId: 'men-individual',

    bxhMode: 'individual',    // 'individual' | 'team' | 'daily'
    teamSort: 'total',        // 'total' | 'avg'
    dailyDate: '2026-11-29',
    bxhSearch: '',
    bxhSexFilter: 'all',
    bxhTeamFilter: 'all',
    showBlockedOnBxh: true,
    timelineExpanded: false,
    isLoadingSkeleton: false,
    lastHighlightedUserId: null,

    myActivityFilter: 'all',
    myActivitySearch: '',
    myActivitySort: 'newest', // 'newest' | 'points_desc' | 'dist_desc'
    myActivityPage: 1,
    myActivityPageSize: 6,
    myTeamId: 't2',
    myAppealStatus: null,     // null | 'open'
    myAppealMessage: '',
    consentChecked: true,

    // Join Event Screen State (UC-02: POST /api/events/:slug/join)
    joinedEventSlugs: ['nsn-23-vung-buoc-vuon-xa'],
    joinForm: {
      displayName: 'Nguyễn Tất Thủy',
      sex: 'M',
      teamId: 't2',
      scopeReadAll: true,
      consentLeaderboard: true,
      consentAntiCheat: false,
      submitting: false,
      justJoined: false,
      errorMsg: ''
    },

    manageDraft: null,        // bản nháp các trường form sự kiện (giữ khi re-render do luật đổi)
    rulesDraftActive: false,  // true khi STATE.rulesConfig đang là bản nháp luật của form sự kiện
    activityId: null,
    activityReturn: null,     // { page, tab, label } để nút Quay lại
    logSearch: '',
    logStatus: 'all',
    logTeam: 'all',
    boardsDraft: null,        // { boards[], teams[] } bản nháp của form sự kiện
    manageFormTab: 'info',    // 'info' | 'rules'
    manageFormSlug: '',       // '' = tạo mới, slug = đang sửa (page 'manage-form')
    manageSearch: '',
    manageStatus: 'all',      // 'all' | 'draft' | 'upcoming' | 'running' | 'grace' | 'ended'

    eventFinalized: false,
    rulesConfig: {
      // 1. Sports & Pace
      paceMin: '03:30',
      paceMax: '15:00',
      minDistanceKm: 1.0,
      walkEnabled: false,
      walkPaceMin: '06:00',
      walkPaceMax: '20:00',
      walkMinDistanceKm: 1.0,
      paceBasis: 'moving_time',       // 'moving_time' | 'elapsed_time'

      // 2. Source, Device & Dedupe (BR-06, BR-07, BR-08)
      rejectManual: true,
      requireGps: true,
      allowTrainer: false,
      syncDeadlineHours: 72,
      dedupeEnabled: true,
      dedupeOverlapRatio: 0.5,
      wearableRequiredAboveKm: 500,   // '' or number (null if empty)

      // 3. Scoring, Multipliers, Cap & Finish (BR-09, BR-10, BR-11)
      reviewCounts: false,
      dailyCapKm: '',                 // '' = null (không giới hạn), vd 42.2
      sundayMultiplier: 2,
      specialDates: [
        { date: '2026-11-21', mult: 1.5, note: 'Ngày khai mạc giải' }
      ],
      finishMinDays: 12,
      finishMinKmMale: 72,
      finishMinKmFemale: 60,
      finishMinKmDefault: 60,
      finishKmBasis: 'total_km',      // 'total_km' | 'points_km'

      // 4. Split Check, Anti-Cheat Streams & Suspicion (docs/06, docs/09, docs/10)
      splitCheckEnabled: true,
      fastestSplitPace: '03:00',
      maxSpeedKmh: 25,
      fetchStreams: 'always',         // 'always' | 'on_risk'
      hrPolicy: 'top_n',              // 'top_n' | 'threshold' | 'all' | 'off'
      riskReviewThreshold: 25,
      suspectThreshold: 60,
      suspectAction: 'flag_only',     // 'flag_only' | 'hold_new'
      publicBlockedDisplay: 'badge',  // 'badge' | 'hidden'
      activityLogVisibility: 'summary' // 'off' | 'summary' | 'full' (docs/13)
    }
  };

  const cloneRules = r => JSON.parse(JSON.stringify(r));
  const DEFAULT_RULES = cloneRules(STATE.rulesConfig);

  // Luật theo từng sự kiện: lưu ở ev.rules, sự kiện chưa có thì dùng bản sao của mặc định UpRace
  function getEventRules(ev) {
    if (!ev.rules) ev.rules = cloneRules(DEFAULT_RULES);
    return ev.rules;
  }

  function restorePublicRules() {
    const sel = EVENTS.find(e => e.slug === STATE.selectedEventSlug);
    STATE.rulesConfig = sel ? getEventRules(sel) : cloneRules(DEFAULT_RULES);
    STATE.rulesDraftActive = false;
    STATE.manageDraft = null;
    STATE.boardsDraft = null;
  }

  function openEventForm(slug, tab) {
    const ev = slug ? EVENTS.find(x => x.slug === slug) : null;
    STATE.manageFormSlug = slug || '';
    STATE.manageFormTab = tab || 'info';
    STATE.manageDraft = null;
    STATE.boardsDraft = {
      boards: cloneData(ev ? eventBoards(ev) : defaultBoardsFor(null)),
      teams: cloneData(ev ? eventTeams(ev) : [])
    };
    STATE.rulesConfig = cloneRules(ev ? getEventRules(ev) : DEFAULT_RULES);
    STATE.rulesDraftActive = true;
    STATE.page = 'manage-form';
    window.scrollTo({ top: 0, behavior: 'smooth' });
    renderAll();
  }

  const TEAMS = [
    { id: 't1', name: 'Đội Bình Minh', captain: 'Nguyễn Ngọc Uý' },
    { id: 't2', name: 'Đội Tia Chớp', captain: 'Lê Hồng Phong' },
    { id: 't3', name: 'Đội Cao Nguyên', captain: 'Cao Đình Thông' },
    { id: 't4', name: 'Đội Bứt Phá', captain: 'Trần Minh Khuê' }
  ];

  const EVENTS = [
    {
      slug: '50-nam-dlpc-2026',
      code: 'DLPC50',
      name: '50 năm ĐLPC vững bước và phát triển',
      category: 'Thử thách tích luỹ',
      status: 'running',
      statusText: 'Đang diễn ra',
      dateLabel: 'Kết thúc trong 1 ngày',
      fullRange: '21/11/2026 - 00:00 đến 30/11/2026 - 23:59',
      participants: 104,
      totalKm: 7975.4,
      activitiesCount: 1482,
      organizer: 'Nguyễn Ngô Bảo Ngọc · BTC CLB',
      description: 'Giải chạy bộ trực tuyến kỷ niệm 50 năm thành lập đơn vị và thúc đẩy phong trào rèn luyện bền bỉ trong CLB. Tự động đồng bộ hoạt động qua Strava, chấm hợp lệ theo Rule Engine thời gian thực và nhân đôi quãng đường điểm vào Chủ nhật.',
      sports: ['run'],
      featured: true,
      artwork: 'dlpc50'
    },
    {
      slug: 'nsn-23-vung-buoc-vuon-xa',
      code: 'NSN23',
      name: 'NSN 23 VỮNG BƯỚC VƯƠN XA',
      category: 'Thử thách tích luỹ',
      status: 'running',
      statusText: 'Đang diễn ra',
      dateLabel: 'Kết thúc trong 7 ngày',
      fullRange: '23/11/2026 - 00:00 đến 06/12/2026 - 23:59',
      participants: 86,
      totalKm: 4612.8,
      activitiesCount: 910,
      organizer: 'NSN Running Club',
      description: 'Thử thách chạy bộ tích lũy cuối năm dành cho toàn thể thành viên CLB kết nối Strava.',
      sports: ['run', 'trail'],
      featured: true,
      artwork: 'nsn23'
    },
    {
      slug: 'run-your-24-clb-ekiden',
      code: 'RY24',
      name: 'CLB EKIDEN 2026 - TẠO DẤU ẤN TRÊN TỪNG BƯỚC CHẠY',
      category: 'Thi đấu đồng đội',
      status: 'grace',
      statusText: 'Ân hạn đồng bộ 72h',
      dateLabel: '25/10/2026 - 28/11/2026',
      fullRange: '25/10/2026 - 00:00 đến 28/11/2026 - 23:59',
      participants: 99,
      totalKm: 9840.2,
      activitiesCount: 2104,
      organizer: 'Ban Chuyên Môn CLB',
      description: 'Giải thi đấu chia 4 đội cân bằng hạt giống, tính cả tổng km điểm và trung bình km/thành viên.',
      sports: ['run'],
      featured: true,
      artwork: 'run22'
    },
    {
      slug: 'sportsfest-endurance-2026',
      code: 'SF26',
      name: 'CLB SportsFest 2026 - Endurance Challenge',
      category: 'Thử thách tích luỹ',
      status: 'ended',
      statusText: 'Đã chốt kết quả',
      dateLabel: '17/08/2026 - 30/08/2026',
      fullRange: '17/08/2026 - 00:00 đến 30/08/2026 - 23:59',
      participants: 74,
      totalKm: 3290.0,
      activitiesCount: 645,
      organizer: 'BTC CLB Phong Trào',
      description: 'Giải rèn luyện sức bền mùa thu đã hoàn tất đối soát và khoá bảng xếp hạng (Finalized).',
      sports: ['swim', 'run'],
      featured: true,
      artwork: 'swim'
    },
    {
      slug: 'ket-noi-cong-dong-2026',
      code: 'SAFE26',
      name: 'KẾT NỐI CỘNG ĐỒNG - BƯỚC CHÂN XANH 2026',
      category: 'Thi đấu cự ly',
      status: 'ended',
      statusText: 'Đã công bố kết quả',
      dateLabel: '09/09/2026 - 30/09/2026',
      fullRange: '09/09/2026 - 00:00 đến 30/09/2026 - 23:59',
      participants: 112,
      totalKm: 8412.5,
      activitiesCount: 1790,
      organizer: 'Ban Điều Hành CLB',
      description: 'Chiến dịch chạy bộ đồng hành gây quỹ cây xanh nội bộ.',
      sports: ['run'],
      featured: false,
      artwork: 'cyber'
    },
    {
      slug: 'cung-nhau-chay-bo-thang-12',
      code: 'DEC26',
      name: 'Chào Tháng 12 - Cùng nhau giữ lửa đường dài',
      category: 'Thử thách tích luỹ',
      status: 'upcoming',
      statusText: 'Đang mở đăng ký',
      dateLabel: 'Sắp diễn ra trong 1 ngày',
      fullRange: '01/12/2026 - 00:00 đến 31/12/2026 - 23:59',
      participants: 68,
      totalKm: 0,
      activitiesCount: 0,
      organizer: 'Nguyễn Thiên Anh · Đội trưởng',
      description: 'Mở đăng ký sớm để hệ thống đồng bộ sẵn tài khoản Strava trước giờ khai mạc 00:00 ngày 01/12.',
      sports: ['run', 'trail'],
      featured: false,
      artwork: 'watermark'
    },
    {
      slug: 'ra2-pilot-sprint',
      code: 'RA2601',
      name: 'RA2 Pilot Nội Bộ - Kiểm thử Webhook & Rule Engine',
      category: 'Thử thách tích luỹ',
      status: 'ended',
      statusText: 'Đã kết thúc',
      dateLabel: '27/11/2026 - 29/11/2026',
      fullRange: '27/11/2026 - 00:00 đến 29/11/2026 - 16:50',
      participants: 9,
      totalKm: 248.6,
      activitiesCount: 34,
      organizer: 'Nguyễn Thiên Anh',
      description: 'Giải chạy thử nghiệm 9 VĐV trước khi mở rộng quota Strava App Review.',
      sports: ['run'],
      featured: false,
      artwork: 'watermark'
    },
    {
      slug: 'half-marathon-prep-2027',
      code: 'HM2027',
      name: 'Chuẩn bị Half Marathon Đầu Xuân 2027',
      category: 'Thử thách tích luỹ',
      status: 'upcoming',
      statusText: 'Đang mở đăng ký',
      dateLabel: '15/12/2026 - 15/01/2027',
      fullRange: '15/12/2026 - 00:00 đến 15/01/2027 - 23:59',
      participants: 42,
      totalKm: 0,
      activitiesCount: 0,
      organizer: 'Tổ Huấn Luyện CLB',
      description: 'Chương trình tích luỹ nền tảng sức bền hướng tới cự ly 21.1 km.',
      sports: ['run'],
      featured: false,
      artwork: 'watermark'
    }
  ];

  const BOARDS = [
    {
      id: 'men-individual',
      name: '50Y-ĐLPC (Dành cho VĐV Nam)',
      sport: 'Chạy bộ, TrailRun',
      format: 'Cá nhân',
      sexFilter: 'M',
      goalKm: '',
      goalDays: '',
      range: '21/11/2026 - 30/11/2026',
      participants: 64
    },
    {
      id: 'women-individual',
      name: '50Y-ĐLPC (Dành cho VĐV Nữ)',
      sport: 'Chạy bộ, TrailRun',
      format: 'Cá nhân',
      sexFilter: 'F',
      goalKm: '',
      goalDays: '',
      range: '21/11/2026 - 30/11/2026',
      participants: 40
    },
    {
      id: 'club-teams',
      name: 'TEAM ĐLPC · Bảng Đồng đội (4 Đội)',
      sport: 'Chạy bộ, TrailRun',
      format: 'Đồng đội',
      sexFilter: 'all',
      goalKm: 800,
      goalDays: '',
      range: '21/11/2026 - 30/11/2026',
      participants: 104
    },
    {
      id: 'open-all',
      name: 'Bảng Chung Toàn CLB (Nam & Nữ)',
      sport: 'Chạy bộ, TrailRun',
      format: 'Cá nhân mở rộng',
      sexFilter: 'all',
      goalKm: '',
      goalDays: '',
      range: '21/11/2026 - 30/11/2026',
      participants: 104
    }
  ];

  const ATHLETES = [
    { id: 1, name: 'Nguyễn Ngọc Uý', initials: 'NU', sex: 'M', teamId: 't1', pointsKm: 144.2, totalKm: 121.8, validDays: 14, delta: 0, isMe: false, blocked: false, dailyKm: 14.2 },
    { id: 2, name: 'Lê Hồng Phong', initials: 'LP', sex: 'M', teamId: 't2', pointsKm: 120.6, totalKm: 104.2, validDays: 13, delta: 0, isMe: false, blocked: false, dailyKm: 11.5 },
    { id: 3, name: 'Cao Đình Thông', initials: 'CT', sex: 'M', teamId: 't3', pointsKm: 119.1, totalKm: 101.5, validDays: 13, delta: 1, isMe: false, blocked: false, dailyKm: 10.8 },
    { id: 4, name: 'Trần Minh Khuê', initials: 'MK', sex: 'F', teamId: 't4', pointsKm: 116.4, totalKm: 96.4, validDays: 14, delta: 2, isMe: false, blocked: false, dailyKm: 12.6 },
    { id: 5, name: 'Lê Anh Vũ', initials: 'AV', sex: 'M', teamId: 't1', pointsKm: 110.3, totalKm: 94.0, validDays: 12, delta: 6, isMe: false, blocked: false, dailyKm: 9.4 },
    { id: 6, name: 'Nguyễn Tất Thủy', initials: 'TT', sex: 'M', teamId: 't2', pointsKm: 106.0, totalKm: 88.5, validDays: 11, delta: 2, isMe: true, blocked: false, dailyKm: 8.6 },
    { id: 7, name: 'Phạm Hoàng Yến', initials: 'HY', sex: 'F', teamId: 't1', pointsKm: 98.8, totalKm: 82.4, validDays: 12, delta: 3, isMe: false, blocked: false, dailyKm: 8.0 },
    { id: 8, name: 'Đặng Quốc Bảo', initials: 'QB', sex: 'M', teamId: 't3', pointsKm: 92.5, totalKm: 79.1, validDays: 12, delta: 0, isMe: false, blocked: false, dailyKm: 7.2 },
    { id: 9, name: 'Võ Thanh Trúc', initials: 'VT', sex: 'F', teamId: 't2', pointsKm: 86.2, totalKm: 71.6, validDays: 12, delta: 1, isMe: false, blocked: false, dailyKm: 6.5 },
    { id: 10, name: 'Bùi Hữu Nghĩa', initials: 'HN', sex: 'M', teamId: 't4', pointsKm: 74.9, totalKm: 65.0, validDays: 10, delta: 0, isMe: false, blocked: false, dailyKm: 5.4 },
    { id: 11, name: 'Phan Thảo Vy', initials: 'TV', sex: 'F', teamId: 't3', pointsKm: 64.4, totalKm: 56.2, validDays: 9, delta: 4, isMe: false, blocked: false, dailyKm: 6.1 },
    {
      id: 12,
      name: 'Hoàng Gia Huy',
      initials: 'GH',
      sex: 'M',
      teamId: 't4',
      pointsKm: 89.4,
      totalKm: 76.2,
      validDays: 8,
      delta: 0,
      isMe: false,
      blocked: true,
      blockScope: 'event',
      blockReasonCode: 'FALSE_SPORT',
      blockPublicReason: 'Tài khoản bị loại khỏi xếp hạng do vi phạm thể lệ giải.',
      blockInternalReason: 'Hoạt động #13609921 đổi môn từ Ride sang Run, tốc độ đỉnh 60s = 34.2 km/h, gắn giày xe đạp b9921.',
      blockedBy: 'Admin Bảo Ngọc',
      blockedAt: '28/11/2026 21:15',
      dailyKm: 0
    }
  ];

  const MY_ACTIVITIES = [
    {
      id: 1360884120,
      date: '29/11/2026 · 05:42',
      isSunday: true,
      sport: 'Run',
      distanceKm: 14.2,
      countedKm: 14.2,
      multiplier: 2,
      pointsKm: 28.4,
      pace: '05:18 /km',
      device: 'Garmin Forerunner 265',
      status: 'valid',
      reasons: ['SUNDAY_X2'],
      reasonText: 'Chủ nhật nhân đôi điểm tích luỹ (×2)'
    },
    {
      id: 1360791044,
      date: '28/11/2026 · 17:30',
      isSunday: false,
      sport: 'Run',
      distanceKm: 8.6,
      countedKm: 8.6,
      multiplier: 1,
      pointsKm: 8.6,
      pace: '05:42 /km',
      device: 'Garmin Forerunner 265',
      status: 'valid',
      reasons: [],
      reasonText: 'Đủ GPS, nhịp tim & pace chuẩn'
    },
    {
      id: 1360702310,
      date: '27/11/2026 · 06:05',
      isSunday: false,
      sport: 'Run',
      distanceKm: 10.4,
      countedKm: 0,
      multiplier: 1,
      pointsKm: 0,
      pace: '04:52 /km',
      device: 'Garmin Forerunner 265',
      status: 'review',
      reasons: ['SPLIT_TOO_FAST'],
      reasonText: 'Km thứ 4 đạt pace 02:46/km nhanh hơn ngưỡng 03:00/km'
    },
    {
      id: 1360619802,
      date: '26/11/2026 · 05:50',
      isSunday: false,
      sport: 'TrailRun',
      distanceKm: 12.0,
      countedKm: 12.0,
      multiplier: 1,
      pointsKm: 12.0,
      pace: '06:14 /km',
      device: 'COROS Pace 3',
      status: 'valid',
      reasons: ['OVERRIDE'],
      reasonText: 'Admin duyệt hợp lệ: Đoạn đổ dốc đèo có xác nhận đồng hồ'
    },
    {
      id: 1360619899,
      date: '26/11/2026 · 05:51',
      isSunday: false,
      sport: 'Run',
      distanceKm: 11.8,
      countedKm: 0,
      multiplier: 1,
      pointsKm: 0,
      pace: '06:18 /km',
      device: 'Strava iPhone App',
      status: 'duplicate',
      reasons: ['DUPLICATE_OF:1360619802'],
      reasonText: 'Chồng lấn 96% thời gian với #1360619802 (Ưu tiên đồng hồ COROS)'
    },
    {
      id: 1360552190,
      date: '25/11/2026 · 05:35',
      isSunday: false,
      sport: 'Run',
      distanceKm: 9.2,
      countedKm: 9.2,
      multiplier: 1,
      pointsKm: 9.2,
      pace: '05:26 /km',
      device: 'Garmin Forerunner 265',
      status: 'valid',
      reasons: [],
      reasonText: 'Đủ GPS, nhịp tim ổn định (hr_corr = 0.84)'
    },
    {
      id: 1360504112,
      date: '24/11/2026 · 18:45',
      isSunday: false,
      sport: 'Run',
      distanceKm: 4.2,
      countedKm: 0,
      multiplier: 1,
      pointsKm: 0,
      pace: '16:18 /km',
      device: 'Garmin Forerunner 265',
      status: 'rejected',
      reasons: ['PACE_TOO_SLOW'],
      reasonText: 'Pace trung bình 16:18/km chậm hơn ngưỡng tối đa 15:00/km'
    },
    {
      id: 1360448900,
      date: '23/11/2026 · 17:50',
      isSunday: false,
      sport: 'Run',
      distanceKm: 5.0,
      countedKm: 5.0,
      multiplier: 1,
      pointsKm: 5.0,
      pace: '05:50 /km',
      device: 'Garmin Forerunner 265',
      status: 'valid',
      reasons: [],
      reasonText: 'Chạy phục hồi chiều hợp lệ'
    },
    {
      id: 1360412005,
      date: '22/11/2026 · 16:40',
      isSunday: true,
      sport: 'Run',
      distanceKm: 7.4,
      countedKm: 5.0,
      multiplier: 2,
      pointsKm: 10.0,
      pace: '05:38 /km',
      device: 'Garmin Forerunner 265',
      status: 'valid',
      reasons: ['DAILY_CAP', 'SUNDAY_X2'],
      reasonText: 'Chạm trần km ngày (tính 5.0/7.4 km), nhân hệ số Chủ nhật ×2'
    },
    {
      id: 1360398100,
      date: '22/11/2026 · 05:30',
      isSunday: true,
      sport: 'Run',
      distanceKm: 13.5,
      countedKm: 13.5,
      multiplier: 2,
      pointsKm: 27.0,
      pace: '05:12 /km',
      device: 'Garmin Forerunner 265',
      status: 'valid',
      reasons: ['SUNDAY_X2'],
      reasonText: 'Long run Chủ nhật hợp lệ · Nhân đôi điểm (×2)'
    },
    {
      id: 1360390011,
      date: '22/11/2026 · 06:10',
      isSunday: true,
      sport: 'Run',
      distanceKm: 6.5,
      countedKm: 0,
      multiplier: 1,
      pointsKm: 0,
      pace: '05:55 /km',
      device: 'Upload GPX',
      status: 'rejected',
      reasons: ['LATE_SYNC'],
      reasonText: 'Đồng bộ lên Strava sau 81 giờ, vượt hạn chót 72 giờ'
    },
    {
      id: 1360341008,
      date: '21/11/2026 · 18:10',
      isSunday: false,
      sport: 'Run',
      distanceKm: 6.8,
      countedKm: 0,
      multiplier: 1,
      pointsKm: 0,
      pace: '05:04 /km',
      device: 'Garmin Forerunner 265',
      status: 'review',
      reasons: ['GPS_JUMPS'],
      reasonText: 'Phát hiện 3 đoạn nhảy tín hiệu GPS quanh khu cao tầng'
    },
    {
      id: 1360319022,
      date: '21/11/2026 · 05:45',
      isSunday: false,
      sport: 'Run',
      distanceKm: 8.0,
      countedKm: 8.0,
      multiplier: 1.5,
      pointsKm: 12.0,
      pace: '05:22 /km',
      device: 'Garmin Forerunner 265',
      status: 'valid',
      reasons: ['EVENT_OPEN_X1.5'],
      reasonText: 'Ngày khai mạc giải · Nhân hệ số đặc biệt ×1.5'
    },
    {
      id: 1360288710,
      date: '20/11/2026 · 19:15',
      isSunday: false,
      sport: 'Run',
      distanceKm: 5.0,
      countedKm: 0,
      multiplier: 1,
      pointsKm: 0,
      pace: '05:30 /km',
      device: 'Máy chạy bộ (Treadmill)',
      status: 'rejected',
      reasons: ['TREADMILL', 'NO_GPS'],
      reasonText: 'Hoạt động chạy máy trong nhà không có GPS (allow_trainer = false)'
    },
    {
      id: 1360255109,
      date: '19/11/2026 · 06:00',
      isSunday: false,
      sport: 'Run',
      distanceKm: 7.4,
      countedKm: 7.4,
      multiplier: 1,
      pointsKm: 7.4,
      pace: '05:34 /km',
      device: 'COROS Pace 3',
      status: 'valid',
      reasons: [],
      reasonText: 'Đủ GPS, nhịp tim & pace chuẩn'
    },
    {
      id: 1360211045,
      date: '18/11/2026 · 17:40',
      isSunday: false,
      sport: 'Run',
      distanceKm: 6.1,
      countedKm: 6.1,
      multiplier: 1,
      pointsKm: 6.1,
      pace: '05:48 /km',
      device: 'Garmin Forerunner 265',
      status: 'valid',
      reasons: [],
      reasonText: 'Đủ GPS, nhịp tim & pace chuẩn'
    }
  ];

  const REVIEW_QUEUE = [
    {
      activityId: 1360702310,
      athleteId: 6,
      athleteName: 'Nguyễn Tất Thủy',
      teamName: 'Đội Tia Chớp',
      date: '27/11 · 06:05',
      distanceKm: 10.4,
      pace: '04:52 /km',
      device: 'Garmin Forerunner 265',
      flags: ['SPLIT_TOO_FAST (Km 4: 2:46/km)'],
      streamMetrics: 'peak_60s: 21.8 km/h · hr_corr: 0.78 · avg_hr: 166 bpm',
      riskScore: 15,
      decision: null
    },
    {
      activityId: 1360912008,
      athleteId: 10,
      athleteName: 'Bùi Hữu Nghĩa',
      teamName: 'Đội Bứt Phá',
      date: '29/11 · 16:20',
      distanceKm: 16.2,
      pace: '04:18 /km',
      device: 'Tệp .GPX Upload (Không rõ thiết bị)',
      flags: ['HR_NOT_FOLLOWING_SPEED (+25)', 'FILE_UPLOAD (+15)', 'SPEED_TOO_UNIFORM (+15)'],
      streamMetrics: 'peak_60s: 26.4 km/h · hr_corr: 0.04 · cadence_zero: 42%',
      riskScore: 55,
      decision: null
    },
    {
      activityId: 1360871190,
      athleteId: 11,
      athleteName: 'Phan Thảo Vy',
      teamName: 'Đội Cao Nguyên',
      date: '28/11 · 06:15',
      distanceKm: 8.1,
      pace: '05:05 /km',
      device: 'Apple Watch Series 9',
      flags: ['GPS_JUMPS (4 điểm nhảy khu nhà cao tầng +20)'],
      streamMetrics: 'peak_60s: 19.2 km/h · hr_corr: 0.81 · warmup_rise: +28 bpm',
      riskScore: 20,
      decision: null
    }
  ];

  const SUSPECT_USERS = [
    {
      userId: 10,
      name: 'Bùi Hữu Nghĩa',
      initials: 'HN',
      teamId: 't4',
      teamName: 'Đội Bứt Phá',
      score: 68,
      level: 'suspect',
      reviewCount: 3,
      patterns: ['COPIED_ROUTE (+50 · Trùng hash 99% với #13604412)', 'REPEATED_REVIEW (+20)'],
      derivedDetail: 'hr_speed_corr = 0.04 (tim phẳng không theo tốc độ) · cadence_zero_pct = 42% · 2 tệp GPX tải lên thủ công cách 14 phút so với VĐV khác.',
      changeHistory: '28/11 19:04: Đổi môn từ VirtualRide -> Run trên Strava',
      status: 'open'
    },
    {
      userId: 11,
      name: 'Phan Thảo Vy',
      initials: 'TV',
      teamId: 't3',
      teamName: 'Đội Cao Nguyên',
      score: 35,
      level: 'watch',
      reviewCount: 1,
      patterns: ['ONBOARD_SPIKE (+15)', 'GPS_JUMPS (+20)'],
      derivedDetail: 'hr_speed_corr = 0.81 (tốt) · Nhiễu sóng GPS tại khu chung cư trung tâm · Đồng hồ Apple Watch thật.',
      changeHistory: 'Không có lịch sử đổi môn',
      status: 'open'
    }
  ];

  const APPEALS = [
    {
      id: 401,
      blockId: 88,
      userId: 12,
      athleteName: 'Hoàng Gia Huy',
      teamName: 'Đội Bứt Phá',
      reasonCode: 'FALSE_SPORT',
      blockedBy: 'Admin Bảo Ngọc',
      createdAt: '29/11/2026 09:12',
      message: 'Sáng 28/11 em đạp xe đi làm nhưng bấm nhầm nút Run trên đồng hồ, tối về em đã xoá trên Strava. Mong BTC gỡ chặn để các buổi chạy bộ thật trước đó vẫn được ghi nhận cho đội.',
      status: 'open'
    }
  ];

  const DAILY_BARS = [
    { d: '17', km: 5.2, sun: false },
    { d: '18', km: 0, sun: false },
    { d: '19', km: 7.4, sun: false },
    { d: '20', km: 6.1, sun: false },
    { d: '21', km: 8.0, sun: false },
    { d: '22', km: 13.5, sun: true },
    { d: '23', km: 5.0, sun: false },
    { d: '24', km: 0, sun: false },
    { d: '25', km: 9.2, sun: false },
    { d: '26', km: 12.0, sun: false },
    { d: '27', km: 0, sun: false },
    { d: '28', km: 8.6, sun: false },
    { d: '29', km: 14.2, sun: true },
    { d: '30', km: 0, sun: false }
  ];

  /* ── 4. Utility Formatters ────────────────────────────────────────────── */
  function fmtKm(n) {
    if (n == null) return '—';
    return Number(n).toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  }

  function fmtInt(n) {
    return Number(n).toLocaleString('en-US');
  }

  function getTeamName(teamId) {
    const t = TEAMS.find(x => x.id === teamId);
    return t ? t.name : 'Tự do';
  }

  function getSelectedEvent() {
    return EVENTS.find(e => e.slug === STATE.selectedEventSlug) || EVENTS[0];
  }

  function getSelectedBoard() {
    const bs = eventBoards(getSelectedEvent());
    return bs.find(b => b.id === STATE.selectedBoardId) || bs[0];
  }

  function showToast(title, detail) {
    const stack = document.getElementById('toast-stack');
    if (!stack) return;
    const item = document.createElement('div');
    item.className = 'toast-item';
    item.innerHTML = `
      <span style="color:#38bdf8;margin-top:2px">${ICONS.bolt}</span>
      <div>
        <div style="font-weight:700">${title}</div>
        ${detail ? `<div style="color:#cbd5e1;font-size:0.78rem;margin-top:2px">${detail}</div>` : ''}
      </div>
    `;
    stack.appendChild(item);
    setTimeout(() => {
      item.style.opacity = '0';
      item.style.transform = 'translateY(6px)';
      setTimeout(() => item.remove(), 220);
    }, 3600);
  }

  /* ── 5. Render Navigation & Demo Controls ─────────────────────────────── */
  function renderChrome() {
    const openReviews = REVIEW_QUEUE.filter(r => !r.decision).length;
    const openSuspects = SUSPECT_USERS.filter(s => s.status === 'open').length;
    const openAppeals = APPEALS.filter(a => a.status === 'open').length;
    const adminTotalCount = openReviews + openSuspects + openAppeals;

    // Role pills
    document.querySelectorAll('[data-role-btn]').forEach(btn => {
      btn.classList.toggle('active', btn.getAttribute('data-role-btn') === STATE.role);
    });
    const joinShortcut = document.querySelector('[data-action="go-join-screen"]');
    if (joinShortcut && joinShortcut.classList.contains('sim-pill')) {
      joinShortcut.classList.toggle('active', STATE.page === 'join');
    }

    // Desktop nav links
    document.querySelectorAll('[data-nav-target]').forEach(btn => {
      const target = btn.getAttribute('data-nav-target');
      let isActive = false;
      if (target === 'events' && STATE.page === 'events') isActive = true;
      if (target === 'leaderboard' && STATE.page === 'event-detail' && STATE.eventTab !== 'me') isActive = true;
      if (target === 'me' && STATE.page === 'event-detail' && (STATE.eventTab === 'me' || STATE.eventTab === 'my-log')) isActive = true;
      if (target === 'log' && (STATE.page === 'activity-log' || STATE.page === 'activity')) isActive = true;
      if (target === 'manage' && (STATE.page === 'manage' || STATE.page === 'manage-form')) isActive = true;
      btn.classList.toggle('active', isActive);
    });

    const badgeEl = document.getElementById('admin-nav-count');
    if (badgeEl) {
      badgeEl.textContent = String(adminTotalCount);
      badgeEl.classList.toggle('hidden', adminTotalCount === 0);
    }

    // Topbar right user slot
    const userSlot = document.getElementById('topbar-user-slot');
    if (userSlot) {
      if (STATE.role === 'guest') {
        userSlot.innerHTML = `
          <button class="btn btn-strava" data-action="open-strava-login">
            ${ICONS.strava}
            <span>Connect with Strava</span>
          </button>
        `;
      } else {
        const label = STATE.role === 'admin'
          ? 'Bảo Ngọc (Admin)'
          : STATE.role === 'blocked'
            ? 'Hoàng Gia Huy (Bị chặn)'
            : 'Nguyễn Tất Thủy';
        const initials = STATE.role === 'admin' ? 'BN' : STATE.role === 'blocked' ? 'GH' : 'TT';
        const avColor = STATE.role === 'blocked'
          ? { bg: '#fee2e2', fg: '#b91c1c', border: '#fecaca' }
          : { bg: '#eef4ff', fg: '#1451f5', border: '#dbeafe' };
        userSlot.innerHTML = `
          <div class="ws-indicator" title="Durable Object LeaderboardRoom đang kết nối WebSocket">
            <span class="live-dot"></span>
            <span>LIVE · WS</span>
          </div>
          <button class="user-chip btn" data-action="go-my-progress">
            ${renderAvatar(initials, 'av-sm', avColor)}
            <span>${label}</span>
          </button>
        `;
      }
    }
  }

  /* ── 6. Page 1: Events Explore (Image 3 + Image 4) ────────────────────── */
  function renderEventCard(ev) {
    const pillClass = ev.status === 'running'
      ? 'status-running'
      : ev.status === 'grace'
        ? 'status-grace'
        : ev.status === 'upcoming'
          ? 'status-upcoming'
          : 'status-ended';

    const sportIcons = ev.sports.map(sp => ICONS[sp] || ICONS.run).join('');

    return `
      <article class="event-card card-interactive" data-open-event="${ev.slug}" tabindex="0" role="button" aria-label="Xem sự kiện ${ev.name}">
        <div class="event-card-media">
          <span class="status-pill ${pillClass}">${ev.statusText}</span>
          <span class="sport-circle-badge" title="Bộ môn hợp lệ">${sportIcons}</span>
          ${renderEventArtwork(ev.artwork, ev.code)}
        </div>
        <div class="event-card-body">
          <span class="category-tag">${ev.category}</span>
          <h3 class="event-card-title">${ev.name}</h3>
          <div class="event-meta-list">
            <div class="event-meta-row">
              ${ICONS.calendar}
              <span>${ev.dateLabel}</span>
            </div>
            <div class="event-meta-row">
              ${ICONS.users}
              <span><strong class="tabular" style="color:var(--ink-secondary)">${fmtInt(ev.participants)}</strong> người tham gia</span>
            </div>
          </div>
          <span class="event-card-cta btn">Xem chi tiết</span>
        </div>
      </article>
    `;
  }

  /* ── 6b. Dashboard tổng quan toàn bộ sự kiện (trang Sự kiện) ───────────── */
  function renderClubDashboard() {
    const evs = EVENTS.filter(e => e.published !== false && e.status !== 'blocked');
    const sum = k => evs.reduce((t, e) => t + (e[k] || 0), 0);
    const byStatus = st => evs.filter(e => e.status === st).length;
    const live = byStatus('running') + byStatus('grace');
    const totalKm = sum('totalKm');
    const totalActs = sum('activitiesCount');
    const validCount = ACTIVITY_LOG.filter(a => a.status === 'valid').length;
    const validRate = ACTIVITY_LOG.length ? Math.round((validCount / ACTIVITY_LOG.length) * 100) : 0;
    const km14 = DAILY_BARS.reduce((t, b) => t + b.km, 0);

    const kpi = (label, value, unit, sub) => `
      <div class="act-stat">
        <div class="act-stat-value">${value}${unit ? `<small>${unit}</small>` : ''}</div>
        <div class="act-stat-label">${label}</div>
        ${sub ? `<div class="text-xs text-muted" style="margin-top:3px">${sub}</div>` : ''}
      </div>`;

    const ranked = evs.filter(e => e.totalKm > 0).sort((a, b) => b.totalKm - a.totalKm).slice(0, 6);
    const maxKm = Math.max(1, ...ranked.map(e => e.totalKm));
    const statusOrder = [['running', 'Đang diễn ra', '#16a34a'], ['grace', 'Ân hạn đồng bộ', '#d97706'], ['upcoming', 'Sắp diễn ra', '#1451f5'], ['ended', 'Đã kết thúc', '#94a3b8']];
    const maxDay = Math.max(15, ...DAILY_BARS.map(b => b.km));

    return `
      <section class="dash-section" aria-labelledby="dash-heading">
        <div class="flex-between flex-wrap mb-3" style="gap:8px">
          <div>
            <h2 id="dash-heading" class="section-bar-title">Tổng quan toàn bộ sự kiện</h2>
            <p class="text-xs text-muted" style="margin-top:4px">Số liệu tổng hợp của ${evs.length} sự kiện đang công khai. Cập nhật theo thời gian thực từ Strava.</p>
          </div>
          <span class="badge badge-blue"><span class="live-dot"></span> Trực tiếp</span>
        </div>

        <div class="act-stat-strip" style="--cols:6">
          ${kpi('Sự kiện', evs.length, '', `${live} đang chạy · ${byStatus('upcoming')} sắp tới`)}
          ${kpi('Lượt tham gia', fmtInt(sum('participants')), '', 'cộng dồn các sự kiện')}
          ${kpi('Tổng quãng đường', fmtInt(Math.round(totalKm)), ' km', 'km thực hợp lệ')}
          ${kpi('Hoạt động ghi nhận', fmtInt(totalActs), '', 'đã đồng bộ từ Strava')}
          ${kpi('Tỷ lệ hợp lệ', validRate, '%', `${validCount}/${ACTIVITY_LOG.length} hoạt động gần đây`)}
          ${kpi('14 ngày gần nhất', fmtKm(km14), ' km', 'toàn CLB')}
        </div>

        <div class="dash-grid">
          <div class="dash-card">
            <h3 class="dash-card-title">Quãng đường theo sự kiện</h3>
            ${ranked.map(e => `
              <button type="button" class="dash-bar-row" data-open-event="${e.slug}" title="${esc(e.name)}">
                <span class="dash-bar-name">${esc(e.code)}<small>${esc(e.statusText)}</small></span>
                <span class="dash-bar-track"><span style="width:${Math.max(3, Math.round((e.totalKm / maxKm) * 100))}%"></span></span>
                <span class="dash-bar-val num">${fmtInt(Math.round(e.totalKm))} km</span>
              </button>`).join('') || '<p class="text-sm text-muted">Chưa có dữ liệu.</p>'}
          </div>

          <div class="dash-card">
            <h3 class="dash-card-title">Trạng thái sự kiện</h3>
            <div class="dash-stack" role="img" aria-label="Phân bổ trạng thái sự kiện">
              ${statusOrder.map(([k, , c]) => byStatus(k) ? `<span style="flex:${byStatus(k)};background:${c}"></span>` : '').join('')}
            </div>
            <ul class="dash-legend">
              ${statusOrder.map(([k, label, c]) => `<li><i style="background:${c}"></i>${label}<b class="num">${byStatus(k)}</b></li>`).join('')}
            </ul>
            <h3 class="dash-card-title" style="margin-top:18px">Km toàn CLB 14 ngày</h3>
            <div class="daily-chart" aria-label="Biểu đồ km theo ngày" style="height:96px">
              ${DAILY_BARS.map(b => {
                const h = b.km > 0 ? Math.max(8, Math.round((b.km / maxDay) * 70)) : 4;
                return `<div class="day-bar-col" title="Ngày ${b.d}/11: ${b.km} km${b.sun ? ' (CN ×2)' : ''}"><div class="day-bar ${b.sun ? 'sunday' : ''} ${b.km === 0 ? 'empty' : ''}" style="height:${h}px"></div><span class="mono" style="font-size:0.62rem;color:var(--ink-muted)">${b.d}</span></div>`;
              }).join('')}
            </div>
          </div>
        </div>
      </section>
    `;
  }

  function renderEventsPage() {
    const featuredList = EVENTS.filter(e => e.featured && e.published !== false && e.status !== 'blocked');
    const orderedFeatured = [];
    for (let i = 0; i < 3; i++) {
      orderedFeatured.push(featuredList[(STATE.featuredOffset + i) % featuredList.length]);
    }

    const q = STATE.eventSearch.trim().toLowerCase();
    const filteredEvents = EVENTS.filter(e => {
      if (e.published === false || e.status === 'blocked') return false;
      if (STATE.eventStatusFilter !== 'all' && e.status !== STATE.eventStatusFilter) return false;
      if (q && !e.name.toLowerCase().includes(q) && !e.code.toLowerCase().includes(q)) return false;
      return true;
    });

    return `
      <div class="container">
        <!-- Featured Events Blue Showcase (Image 3 Reference) -->
        <section class="featured-showcase" aria-labelledby="featured-heading">
          <div class="featured-header">
            <div>
              <h1 id="featured-heading" class="section-bar-title">Sự kiện nổi bật</h1>
              <p class="featured-sub">Bạn đã sẵn sàng cho thử thách tích luỹ tiếp theo cùng CLB?</p>
            </div>
            <div class="carousel-controls">
              <button class="circle-nav-btn btn" data-action="featured-prev" aria-label="Sự kiện trước">${ICONS.chevronLeft}</button>
              <button class="circle-nav-btn btn" data-action="featured-next" aria-label="Sự kiện tiếp">${ICONS.chevronRight}</button>
            </div>
          </div>

          <div class="featured-grid">
            ${orderedFeatured.map(renderEventCard).join('')}
          </div>

          <div class="carousel-dots" aria-hidden="true">
            ${featuredList.map((_, idx) => `<span class="carousel-dot ${idx === STATE.featuredOffset ? 'active' : ''}"></span>`).join('')}
          </div>
        </section>

        ${renderClubDashboard()}

        <!-- All Events Grid (Image 4 Reference) -->
        <section class="all-events-section" aria-labelledby="all-events-heading">
          <div class="all-events-toolbar">
            <h2 id="all-events-heading" class="section-bar-title accent-blue">Tất cả sự kiện</h2>
            <div class="search-filter-group">
              <div class="input-search-wrap">
                ${ICONS.search}
                <input
                  id="event-search-input"
                  type="search"
                  class="input-field"
                  placeholder="Tìm kiếm tên, mã sự kiện (vd: DLPC50)..."
                  value="${STATE.eventSearch}"
                />
              </div>
              <select id="event-status-select" class="select-field" aria-label="Lọc trạng thái sự kiện">
                <option value="all" ${STATE.eventStatusFilter === 'all' ? 'selected' : ''}>Bộ lọc: Tất cả trạng thái</option>
                <option value="running" ${STATE.eventStatusFilter === 'running' ? 'selected' : ''}>Đang diễn ra</option>
                <option value="grace" ${STATE.eventStatusFilter === 'grace' ? 'selected' : ''}>Ân hạn đồng bộ 72h</option>
                <option value="upcoming" ${STATE.eventStatusFilter === 'upcoming' ? 'selected' : ''}>Đang mở đăng ký</option>
                <option value="ended" ${STATE.eventStatusFilter === 'ended' ? 'selected' : ''}>Đã kết thúc / Chốt giải</option>
              </select>
            </div>
          </div>

          ${filteredEvents.length > 0 ? `
            <div class="events-grid-4">
              ${filteredEvents.map(renderEventCard).join('')}
            </div>
          ` : `
            <div class="auth-gate-box">
              <div style="color:var(--ink-faint);display:grid;place-items:center;margin-bottom:10px">${ICONS.search}</div>
              <h3 style="font-size:1.05rem;font-weight:700">Không tìm thấy sự kiện phù hợp</h3>
              <p class="text-sm text-muted mt-2 mb-4">Thử từ khoá khác hoặc xoá bộ lọc trạng thái hiện tại.</p>
              <button class="btn btn-outline" data-action="reset-event-filters">Xoá bộ lọc</button>
            </div>
          `}
        </section>
      </div>
    `;
  }

  /* ── 7. Page 2: Event Detail (Image 2 + Image 5 + Image 1 + My Progress) ─ */
  function renderBlockedUserBanner(ev) {
    if (STATE.role !== 'blocked') return '';
    return `
      <div class="blocked-alert-banner" role="alert">
        <div style="display:flex;align-items:flex-start;gap:12px">
          <span style="color:var(--danger-text);margin-top:3px">${ICONS.ban}</span>
          <div>
            <div style="font-weight:700;color:var(--danger-text)">
              Tài khoản của bạn đang bị loại khỏi xếp hạng giải "${ev.name}"
            </div>
            <p class="text-sm" style="color:#7f1d1d;margin-top:3px">
              Lý do công khai: <strong>Vi phạm thể lệ giải</strong> · Phạm vi: Sự kiện này. Nếu bạn cho rằng đây là nhầm lẫn, hãy gửi kháng nghị để BTC xem xét (tối đa 1 kháng nghị mở).
            </p>
          </div>
        </div>
        <div style="flex-shrink:0">
          ${STATE.myAppealStatus === 'open'
            ? `<span class="badge badge-warn" style="padding:6px 12px;font-size:0.78rem">Kháng nghị đang chờ BTC xử lý</span>`
            : `<button class="btn btn-danger" data-action="open-appeal-modal">Gửi kháng nghị</button>`
          }
        </div>
      </div>
    `;
  }

  function renderOrganizerSidebar(ev) {
    return `
      <aside class="side-stack">
        <div class="side-card">
          <h3 class="side-card-title">Đơn vị tổ chức</h3>
          <div style="display:flex;align-items:center;gap:12px;margin-bottom:16px">
            ${renderAvatar('UR', '', { bg: '#eef4ff', fg: '#1451f5', border: '#bfdbfe' })}
            <div>
              <div style="font-weight:700;font-size:0.92rem">${ev.organizer}</div>
              <div class="text-xs text-muted">Câu lạc bộ Chạy bộ Nội bộ</div>
            </div>
          </div>
          <button class="btn btn-outline w-full" data-action="contact-organizer">Liên hệ BTC</button>
        </div>

        <div class="side-card">
          <h3 class="side-card-title">Đồng bộ & Bảo mật dữ liệu</h3>
          <div class="info-kv-list">
            <div class="info-kv-item">${ICONS.bolt} <span>Webhook Strava: <strong>&lt; 2 phút (p95)</strong></span></div>
            <div class="info-kv-item">${ICONS.lock} <span>Chỉ hiển thị <strong>tổng km & số ngày</strong>, ẩn bản đồ/tên bài chạy riêng tư</span></div>
          </div>
          <div style="margin-top:14px;padding-top:12px;border-top:1px solid var(--border-subtle);display:flex;align-items:center;justify-content:space-between;font-size:0.76rem;font-weight:700;color:var(--strava-orange)">
            <span style="display:inline-flex;align-items:center;gap:5px">${ICONS.strava} POWERED BY STRAVA</span>
            <span class="mono" style="color:var(--ink-muted)">TZ: UTC+7</span>
          </div>
        </div>
      </aside>
    `;
  }

  /* Tab 1: Overview (Image 2 Reference) */
  function renderOverviewTab(ev) {
    const activeAthletes = ATHLETES.filter(a => !a.blocked);
    const totalPointsKm = activeAthletes.reduce((s, a) => s + a.pointsKm, 0) + 6912.0;

    return `
      <div class="detail-split">
        <div>
          <div class="overview-stats-grid">
            <div class="tinted-stat-card">
              <div class="tinted-stat-icon">${ICONS.route}</div>
              <div class="tinted-stat-value num">${fmtKm(totalPointsKm)} km</div>
              <div class="tinted-stat-label">Tổng quãng đường tích luỹ</div>
            </div>
            <div class="tinted-stat-card">
              <div class="tinted-stat-icon">${ICONS.user}</div>
              <div class="tinted-stat-value num">${fmtInt(ev.participants)}</div>
              <div class="tinted-stat-label">Vận động viên tham gia</div>
            </div>
            <div class="tinted-stat-card">
              <div class="tinted-stat-icon">${ICONS.clipboard}</div>
              <div class="tinted-stat-value num">${fmtInt(ev.activitiesCount)}</div>
              <div class="tinted-stat-label">Hoạt động hợp lệ</div>
            </div>
          </div>

          <div style="margin-bottom:26px">
            <h3 style="font-size:1.05rem;font-weight:700;margin-bottom:10px">Mô tả sự kiện</h3>
            <p style="color:var(--ink-secondary);font-size:0.92rem;line-height:1.68;max-width:68ch">
              ${ev.description}
            </p>
          </div>

          <div style="border-top:1px solid var(--border-subtle);padding-top:22px">
            <h3 style="font-size:1.05rem;font-weight:700;margin-bottom:14px">Tóm tắt thể lệ tự động (Rule Engine)</h3>
            <div class="rule-cards-row">
              <div class="rule-mini-card">
                ${ICONS.gauge}
                <div class="rule-mini-val num">${STATE.rulesConfig.paceMax} - ${STATE.rulesConfig.paceMin} /km</div>
                <div class="rule-mini-lbl">Pace TB hợp lệ (Moving time)</div>
              </div>
              <div class="rule-mini-card">
                ${ICONS.trophy}
                <div class="rule-mini-val num">${STATE.rulesConfig.finishMinDays} ngày · ${STATE.rulesConfig.finishMinKmFemale}-${STATE.rulesConfig.finishMinKmMale} km</div>
                <div class="rule-mini-lbl">Điều kiện Hoàn thành giải</div>
              </div>
              <div class="rule-mini-card">
                ${ICONS.calendar}
                <div class="rule-mini-val num">Chủ nhật ×${STATE.rulesConfig.sundayMultiplier} · Sync ${STATE.rulesConfig.syncDeadlineHours}h</div>
                <div class="rule-mini-lbl">Nhân hệ số & Hạn đồng bộ</div>
              </div>
            </div>
          </div>
        </div>

        ${renderOrganizerSidebar(ev)}
      </div>
    `;
  }

  /* Tab 2A: Competition Boards List (Image 5 Reference) */
  function renderBoardsListView(ev) {
    return `
      <div>
        <h2 style="font-size:1.15rem;font-weight:700;margin-bottom:18px">Bảng thi đấu thử thách tích luỹ</h2>
        <div class="detail-split">
          <div class="boards-grid">
            ${eventBoards(ev).map(b => `
              <button class="board-card" data-select-board="${b.id}">
                <div class="board-card-top">
                  <span class="board-card-name">${b.name}</span>
                  <span class="board-chart-icon">${ICONS.chart}</span>
                </div>
                <div class="board-meta-grid">
                  <div>
                    <div class="board-meta-label">Bộ môn</div>
                    <div class="board-meta-val">${b.sport}</div>
                  </div>
                  <div>
                    <div class="board-meta-label">Hình thức thi đấu</div>
                    <div class="board-meta-val">${b.format}</div>
                  </div>
                  <div>
                    <div class="board-meta-label">Thời gian diễn ra</div>
                    <div class="board-meta-val tabular">${boardRange(ev, b)}</div>
                  </div>
                  <div>
                    <div class="board-meta-label">Tham gia</div>
                    <div class="board-meta-val tabular">${b.participants} VĐV</div>
                  </div>
                </div>
                <div class="board-card-footer">
                  <span>Xem chi tiết</span>
                  ${ICONS.arrowRight}
                </div>
              </button>
            `).join('')}
          </div>

          ${renderOrganizerSidebar(ev)}
        </div>
      </div>
    `;
  }

  /* Leaderboard Content inside Board Detail (Image 1 Reference + Team/Daily + Guest Gate) */
  function renderLeaderboardSection(board) {
    if (STATE.role === 'guest') {
      return `
        <div class="auth-gate-box">
          <div style="width:48px;height:48px;border-radius:14px;background:#fff3ed;color:var(--strava-orange);display:grid;place-items:center;margin:0 auto 14px">
            ${ICONS.lock}
          </div>
          <h3 style="font-size:1.12rem;font-weight:800">Đăng nhập thành viên CLB để xem Bảng xếp hạng</h3>
          <p class="text-sm text-muted mt-2 mb-4">
            Tuân thủ chính sách Strava API: Bảng xếp hạng chỉ hiển thị số liệu tổng hợp (km điểm, số ngày hợp lệ) nội bộ cho thành viên CLB đã xác thực và đồng ý chia sẻ.
          </p>
          <label style="display:inline-flex;align-items:center;gap:8px;font-size:0.82rem;color:var(--ink-secondary);margin-bottom:16px;cursor:pointer;text-align:left">
            <input type="checkbox" id="guest-consent-chk" ${STATE.consentChecked ? 'checked' : ''} style="width:16px;height:16px;accent-color:var(--brand-600)" />
            <span>Tôi đồng ý chia sẻ tổng km & số ngày hợp lệ trên BXH nội bộ CLB</span>
          </label>
          <div>
            <button class="btn btn-strava" data-action="connect-strava-now">
              ${ICONS.strava}
              <span>Connect with Strava</span>
            </button>
          </div>
        </div>
      `;
    }

    if (STATE.isLoadingSkeleton) {
      return `
        <div class="bxh-shell">
          <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:12px;max-width:560px;margin:10px auto 24px;align-items:end">
            <div class="skeleton" style="height:110px"></div>
            <div class="skeleton" style="height:140px"></div>
            <div class="skeleton" style="height:96px"></div>
          </div>
          <div style="display:flex;flex-direction:column;gap:10px">
            <div class="skeleton" style="height:52px"></div>
            <div class="skeleton" style="height:52px"></div>
            <div class="skeleton" style="height:52px"></div>
            <div class="skeleton" style="height:52px"></div>
          </div>
        </div>
      `;
    }

    /* Team Leaderboard Mode (docs/04 §3 & docs/10 §4: exclude blocked members' km!) */
    if (STATE.bxhMode === 'team') {
      const teamStats = TEAMS.map(t => {
        const allMembers = ATHLETES.filter(a => a.teamId === t.id);
        const validMembers = allMembers.filter(a => !a.blocked);
        const totalPoints = validMembers.reduce((s, a) => s + a.pointsKm, 0);
        const avgKm = allMembers.length > 0 ? totalPoints / allMembers.length : 0;
        const finishers = validMembers.filter(a => a.validDays >= STATE.rulesConfig.finishMinDays && a.totalKm >= 60).length;
        return { ...t, membersCount: allMembers.length, blockedCount: allMembers.length - validMembers.length, totalPoints, avgKm, finishers };
      }).sort((a, b) => STATE.teamSort === 'avg' ? b.avgKm - a.avgKm : b.totalPoints - a.totalPoints);

      return `
        <div class="flex-between flex-wrap mt-3 mb-3">
          <div class="text-xs text-muted">Km của tài khoản bị chặn tự động loại khỏi tổng và trung bình đội.</div>
          <div style="display:inline-flex;gap:6px;background:var(--bg-muted);padding:3px;border-radius:var(--radius-md)">
            <button class="sim-pill ${STATE.teamSort === 'total' ? 'active' : ''}" style="color:var(--ink-primary);${STATE.teamSort === 'total' ? 'color:#fff' : ''}" data-team-sort="total">Xếp theo Tổng km</button>
            <button class="sim-pill ${STATE.teamSort === 'avg' ? 'active' : ''}" style="color:var(--ink-primary);${STATE.teamSort === 'avg' ? 'color:#fff' : ''}" data-team-sort="avg">TB km / thành viên</button>
          </div>
        </div>

        <div class="bxh-shell">
          <div class="bxh-head-row">
            <div>Hạng</div>
            <div>Đội thi đấu (Bấm xem thành viên)</div>
            <div class="col-hide-mobile">Hoàn thành</div>
            <div style="text-align:right">${STATE.teamSort === 'avg' ? 'TB km / người' : 'Tổng km điểm'}</div>
          </div>
          <div class="bxh-rows">
            ${teamStats.map((t, i) => `
              <div class="bxh-row card-interactive" data-open-team="${t.id}" role="button" tabindex="0">
                <div class="rank-cell">
                  ${i < 3 ? `<span class="medal-badge medal-${i + 1}">${i + 1}</span>` : i + 1}
                </div>
                <div class="athlete-cell">
                  ${renderAvatar('Đ' + (i + 1), '')}
                  <div class="athlete-info">
                    <div class="athlete-name-line">
                      <span class="athlete-name">${t.name}</span>
                      ${t.id === STATE.myTeamId ? `<span class="badge badge-blue">Đội của tôi</span>` : ''}
                      ${t.blockedCount > 0 ? `<span class="badge badge-neutral">${t.blockedCount} không tính</span>` : ''}
                    </div>
                    <div class="text-xs text-muted">${t.membersCount} thành viên · Đội trưởng: ${t.captain}</div>
                  </div>
                </div>
                <div class="col-hide-mobile text-sm tabular">
                  <strong>${t.finishers}</strong>/${t.membersCount} VĐV
                </div>
                <div style="text-align:right">
                  <div class="num font-bold" style="color:var(--ink-primary)">
                    ${fmtKm(STATE.teamSort === 'avg' ? t.avgKm : t.totalPoints)} km
                  </div>
                  <div class="text-xs text-muted num">
                    ${STATE.teamSort === 'avg' ? `Tổng ${fmtKm(t.totalPoints)} km` : `TB ${fmtKm(t.avgKm)} km/TV`}
                  </div>
                </div>
              </div>
            `).join('')}
          </div>
        </div>
      `;
    }

    /* Individual or Daily Leaderboard Mode (Image 1 Reference) */
    const q = STATE.bxhSearch.trim().toLowerCase();
    const effectiveSex = STATE.bxhSexFilter !== 'all' ? STATE.bxhSexFilter : board.sexFilter;
    const canShowBlocked = STATE.rulesConfig.publicBlockedDisplay !== 'hidden' && STATE.showBlockedOnBxh;

    const filtered = ATHLETES.filter(a => {
      if (a.blocked && !canShowBlocked) return false;
      if (effectiveSex !== 'all' && a.sex !== effectiveSex) return false;
      if (STATE.bxhTeamFilter !== 'all' && a.teamId !== STATE.bxhTeamFilter) return false;
      if (q && !a.name.toLowerCase().includes(q)) return false;
      return true;
    });

    const bonusReviewKm = a => (STATE.rulesConfig.reviewCounts && a.isMe ? 10.4 : 0);
    const metricOf = a => STATE.bxhMode === 'daily'
      ? a.dailyKm * STATE.rulesConfig.sundayMultiplier
      : a.pointsKm + bonusReviewKm(a);

    const activeRanked = filtered
      .filter(a => !a.blocked)
      .sort((a, b) => metricOf(b) - metricOf(a) || b.validDays - a.validDays || a.id - b.id);

    const blockedRows = filtered.filter(a => a.blocked);

    const top1 = activeRanked[0];
    const top2 = activeRanked[1];
    const top3 = activeRanked[2];

    const minGoalKm = effectiveSex === 'F'
      ? STATE.rulesConfig.finishMinKmFemale
      : effectiveSex === 'M'
        ? STATE.rulesConfig.finishMinKmMale
        : STATE.rulesConfig.finishMinKmDefault;

    return `
      <!-- Filter Toolbar (Image 1 Reference + Blocked Toggle) -->
      <div class="search-filter-group mt-3">
        <div class="input-search-wrap" style="flex:1">
          ${ICONS.search}
          <input
            id="bxh-search-input"
            type="search"
            class="input-field"
            placeholder="Nhập tên vận động viên..."
            value="${STATE.bxhSearch}"
          />
        </div>
        <select id="bxh-sex-select" class="select-field" aria-label="Lọc giới tính">
          <option value="all" ${STATE.bxhSexFilter === 'all' ? 'selected' : ''}>Giới tính: Theo bảng</option>
          <option value="M" ${STATE.bxhSexFilter === 'M' ? 'selected' : ''}>Nam</option>
          <option value="F" ${STATE.bxhSexFilter === 'F' ? 'selected' : ''}>Nữ</option>
        </select>
        <select id="bxh-team-select" class="select-field" aria-label="Lọc đội nhóm">
          <option value="all" ${STATE.bxhTeamFilter === 'all' ? 'selected' : ''}>Tất cả đội</option>
          ${TEAMS.map(t => `<option value="${t.id}" ${STATE.bxhTeamFilter === t.id ? 'selected' : ''}>${t.name}</option>`).join('')}
        </select>
      </div>

      <div class="flex-between flex-wrap mt-3">
        <div class="text-xs text-muted">
          ${STATE.bxhMode === 'daily'
            ? `Đang xem BXH ngày <strong>29/11/2026 (Chủ nhật ×2 điểm)</strong>`
            : `Xếp hạng: Km điểm ↓ · Số ngày hợp lệ ↓ · Thời điểm đạt mốc ↑`
          }
        </div>
        <label style="display:inline-flex;align-items:center;gap:7px;font-size:0.78rem;color:var(--ink-secondary);cursor:pointer">
          <input type="checkbox" id="toggle-show-blocked" ${STATE.showBlockedOnBxh ? 'checked' : ''} style="accent-color:var(--brand-600)" />
          <span>Hiện tài khoản bị chặn</span>
        </label>
      </div>

      ${activeRanked.length === 0 && blockedRows.length === 0 ? `
        <div class="auth-gate-box mt-4">
          <h4 style="font-weight:700">Không có vận động viên khớp bộ lọc</h4>
          <p class="text-xs text-muted mt-2 mb-3">Thử xoá từ khoá tìm kiếm hoặc chọn Tất cả đội.</p>
          <button class="btn btn-outline" data-action="reset-bxh-filters">Đặt lại bộ lọc BXH</button>
        </div>
      ` : `
        <div class="bxh-shell">
          ${top1 ? `
            <!-- 3-Step Podium (2 - 1 - 3 Exact Match to Image 1) -->
            <div class="podium-stage" aria-label="Top 3 vận động viên dẫn đầu">
              <div class="podium-col podium-2">
                ${top2 ? `
                  ${renderAvatar(top2.initials, 'av-lg')}
                  <div class="podium-athlete-name">${top2.name}</div>
                  <div class="podium-athlete-km">${fmtKm(metricOf(top2))} km</div>
                ` : `<div style="height:88px"></div>`}
                <div class="podium-pedestal">2</div>
              </div>

              <div class="podium-col podium-1">
                ${renderAvatar(top1.initials, 'av-lg', { bg: '#fef9c3', fg: '#a16207', border: '#fde047' })}
                <div class="podium-athlete-name">${top1.name}</div>
                <div class="podium-athlete-km">${fmtKm(metricOf(top1))} km</div>
                <div class="podium-pedestal">1</div>
              </div>

              <div class="podium-col podium-3">
                ${top3 ? `
                  ${renderAvatar(top3.initials, 'av-lg')}
                  <div class="podium-athlete-name">${top3.name}</div>
                  <div class="podium-athlete-km">${fmtKm(metricOf(top3))} km</div>
                ` : `<div style="height:88px"></div>`}
                <div class="podium-pedestal">3</div>
              </div>
            </div>
          ` : ''}

          <div class="bxh-head-row">
            <div>Hạng</div>
            <div>Tên vận động viên</div>
            <div class="col-hide-mobile">Đội · Ngày HL</div>
            <div style="text-align:right">Quãng đường tích lũy</div>
          </div>

          <div class="bxh-rows">
            ${activeRanked.map((a, idx) => {
              const rank = idx + 1;
              const effTotalKm = a.totalKm + bonusReviewKm(a);
              const effDays = a.validDays + (bonusReviewKm(a) > 0 ? 1 : 0);
              const finishBasisVal = STATE.rulesConfig.finishKmBasis === 'points_km' ? metricOf(a) : effTotalKm;
              const finished = effDays >= STATE.rulesConfig.finishMinDays && finishBasisVal >= minGoalKm;
              const flashClass = STATE.lastHighlightedUserId === a.id ? 'flash-highlight' : '';
              return `
                <div class="bxh-row ${a.isMe ? 'is-me' : ''} ${flashClass}">
                  <div class="rank-cell">
                    ${rank <= 3
                      ? `<span class="medal-badge medal-${rank}">${rank}</span>`
                      : `<span>${rank}</span>`
                    }
                  </div>
                  <div class="athlete-cell">
                    ${renderAvatar(a.initials, '')}
                    <div class="athlete-info">
                      <div class="athlete-name-line">
                        <span class="athlete-name">${a.name}</span>
                        ${a.isMe ? `<span class="badge badge-blue">Bạn</span>` : ''}
                        ${finished ? `<span class="badge badge-ok">${ICONS.check} Hoàn thành</span>` : ''}
                      </div>
                      <div style="display:flex;align-items:center;gap:8px;margin-top:2px">
                        ${a.delta > 0 ? `<span class="delta-up">${ICONS.deltaUp}${a.delta}</span>` : ''}
                        <span class="text-xs text-muted">${getTeamName(a.teamId)} · ${effDays} ngày</span>
                      </div>
                    </div>
                  </div>
                  <div class="col-hide-mobile text-xs text-muted">
                    <div style="font-weight:600;color:var(--ink-secondary)">${getTeamName(a.teamId)}</div>
                    <div class="tabular">${effDays}/${STATE.rulesConfig.finishMinDays} ngày HL</div>
                  </div>
                  <div style="text-align:right">
                    <div class="num font-bold" style="color:var(--ink-primary)">${fmtKm(metricOf(a))} km</div>
                    ${STATE.bxhMode !== 'daily'
                      ? `<div class="text-xs text-muted num">Thực: ${fmtKm(effTotalKm)} km</div>`
                      : `<div class="text-xs text-muted num">CN ×${STATE.rulesConfig.sundayMultiplier}</div>`
                    }
                  </div>
                </div>
              `;
            }).join('')}

            ${blockedRows.map(b => `
              <!-- Blocked Athlete Row at Bottom (docs/10 §8.1: No Rank, Muted, Accessible Badge + Tooltip) -->
              <div class="bxh-row is-blocked">
                <div class="rank-cell">—</div>
                <div class="athlete-cell">
                  ${renderAvatar(b.initials, '', { bg: '#e2e8f0', fg: '#64748b', border: '#cbd5e1' })}
                  <div class="athlete-info">
                    <div class="athlete-name-line">
                      <span class="athlete-name">${b.name}</span>
                      <span class="tooltip-wrap" tabindex="0" aria-label="${b.blockPublicReason}">
                        <span class="badge badge-danger">${ICONS.ban} Đã bị chặn</span>
                        <span class="tooltip-bubble" role="tooltip">${b.blockPublicReason}</span>
                      </span>
                    </div>
                    <div class="text-xs text-muted">${getTeamName(b.teamId)} · Không tính vào BXH & đội</div>
                  </div>
                </div>
                <div class="col-hide-mobile text-xs text-muted">—</div>
                <div style="text-align:right" class="num font-bold">—</div>
              </div>
            `).join('')}
          </div>
        </div>
      `}
    `;
  }

  /* Tab 2B: Board Detail + Rules + Podium + Sidebar Timeline (Image 1 Exact Reference) */
  function renderBoardDetailView(ev) {
    const board = getSelectedBoard();
    return `
      <div>
        <button class="btn btn-outline mb-4" data-action="back-to-boards-list">
          ${ICONS.arrowLeft}
          <span>Tất cả bảng thi đấu</span>
        </button>

        <div class="detail-split">
          <!-- Left Main Column (Image 1) -->
          <div>
            <h2 style="font-family:var(--font-display);font-size:1.4rem;font-weight:800;margin-bottom:18px">
              ${board.name}
            </h2>

            <!-- Goal Completion Box -->
            <div style="margin-bottom:24px">
              <h3 style="font-size:0.95rem;font-weight:700;margin-bottom:10px">Mục tiêu hoàn thành bảng đấu</h3>
              <div style="display:inline-block;min-width:220px" class="tinted-stat-card">
                <div class="tinted-stat-value blue num">
                  ${boardGoalKm(board)} <span style="font-size:0.95rem;font-weight:700;color:var(--ink-primary)">km</span>
                  <span style="font-size:0.88rem;font-weight:600;color:var(--ink-secondary)"> · ${boardGoalDays(board)} ngày</span>
                </div>
                <div class="tinted-stat-label">Tổng quãng đường thực & số ngày hợp lệ tối thiểu</div>
              </div>
            </div>

            <!-- Activity Validation Rules (docs/06 + Image 1) -->
            <div style="padding-top:20px;border-top:1px solid var(--border-subtle);margin-bottom:26px">
              <h3 style="font-size:1.05rem;font-weight:700;margin-bottom:14px">Quy định đánh giá hoạt động hợp lệ</h3>

              <div class="text-sm font-bold mb-2">Quy định chung</div>
              <div class="rule-box-general">
                <div class="text-xs text-muted mb-2">
                  Nguồn đồng bộ & thiết bị ưu tiên (${STATE.rulesConfig.dedupeEnabled ? `Dedupe chồng lấn ≥ ${Math.round(STATE.rulesConfig.dedupeOverlapRatio * 100)}%` : 'Tắt Dedupe'}):
                </div>
                <div class="text-sm font-bold">
                  Strava OAuth · Garmin Connect, COROS, Suunto, Apple Watch, Polar, Amazfit
                  · ${STATE.rulesConfig.rejectManual ? 'Loại nhập tay (Manual)' : 'Cho phép Manual'}
                  · ${STATE.rulesConfig.requireGps ? 'Bắt buộc GPS' : 'Không bắt buộc GPS'}
                  · ${STATE.rulesConfig.allowTrainer ? 'Cho phép Máy chạy bộ' : 'Loại Máy chạy bộ'}
                  ${STATE.rulesConfig.dailyCapKm ? `· Trần ${STATE.rulesConfig.dailyCapKm} km/ngày` : ''}
                </div>
              </div>

              <div class="text-sm font-bold mb-2">Quy định theo bộ môn</div>
              <div class="rule-cards-row">
                <div class="rule-mini-card">
                  ${ICONS.route}
                  <div class="rule-mini-val num">≥ ${STATE.rulesConfig.minDistanceKm.toFixed(1)} km</div>
                  <div class="rule-mini-lbl">Quãng đường tối thiểu / bài</div>
                </div>
                <div class="rule-mini-card">
                  ${ICONS.gauge}
                  <div class="rule-mini-val num">${STATE.rulesConfig.paceMax} - ${STATE.rulesConfig.paceMin} min/km</div>
                  <div class="rule-mini-lbl">Tốc độ trung bình hợp lệ</div>
                </div>
                <div class="rule-mini-card">
                  ${ICONS.calendar}
                  <div class="rule-mini-val num">Chủ nhật ×${STATE.rulesConfig.sundayMultiplier} · ${STATE.rulesConfig.syncDeadlineHours}h</div>
                  <div class="rule-mini-lbl">Nhân điểm & Hạn đồng bộ</div>
                </div>
              </div>
            </div>

            <!-- Leaderboard Header & Board Type Switcher -->
            <div style="padding-top:20px;border-top:1px solid var(--border-subtle)">
              <div class="flex-between flex-wrap">
                <div style="display:flex;align-items:center;gap:10px">
                  <h3 style="font-size:1.12rem;font-weight:800">Bảng xếp hạng</h3>
                  <button class="btn btn-outline" style="padding:5px 9px" data-action="refresh-bxh-skeleton" title="Làm mới snapshot BXH">
                    ${ICONS.refresh}
                  </button>
                  ${STATE.eventFinalized ? `<span class="badge badge-neutral">${ICONS.lock} Đã khoá kết quả</span>` : ''}
                </div>

                <div style="display:inline-flex;gap:4px;background:var(--bg-muted);padding:4px;border-radius:var(--radius-md)">
                  <button class="sim-pill ${STATE.bxhMode === 'individual' ? 'active' : ''}" style="color:var(--ink-primary);${STATE.bxhMode === 'individual' ? 'color:#fff' : ''}" data-bxh-mode="individual">Cá nhân</button>
                  <button class="sim-pill ${STATE.bxhMode === 'team' ? 'active' : ''}" style="color:var(--ink-primary);${STATE.bxhMode === 'team' ? 'color:#fff' : ''}" data-bxh-mode="team">Đồng đội</button>
                  <button class="sim-pill ${STATE.bxhMode === 'daily' ? 'active' : ''}" style="color:var(--ink-primary);${STATE.bxhMode === 'daily' ? 'color:#fff' : ''}" data-bxh-mode="daily">Theo ngày</button>
                </div>
              </div>

              ${renderLeaderboardSection(board)}
            </div>
          </div>

          <!-- Right Sidebar Cards (Exact Match to Image 1) -->
          <aside class="side-stack">
            <div class="side-card">
              <h3 class="side-card-title">Thông tin chung</h3>
              <div class="info-kv-list">
                <div class="info-kv-item">${ICONS.user} <span>Hình thức thi đấu: <strong>${board.format}</strong></span></div>
                <div class="info-kv-item">${ICONS.run} <span>Bộ môn: <strong>${board.sport}</strong></span></div>
                <div class="info-kv-item">${ICONS.route} <span>Tổng quãng đường: <strong class="num">${fmtKm(ev.totalKm)} km</strong></span></div>
              </div>
            </div>

            <div class="side-card">
              <h3 class="side-card-title">Thời gian diễn ra bảng thi đấu</h3>
              <div class="v-timeline">
                <div class="v-timeline-step done">
                  <span class="v-ring"></span>
                  <div>
                    <div class="v-step-label">Mở đăng ký</div>
                    <div class="v-step-time num">18/11/2026 - 00:00</div>
                  </div>
                </div>
                <div class="v-timeline-step done">
                  <span class="v-ring"></span>
                  <div>
                    <div class="v-step-label">Khoá đổi đội (team_lock_at)</div>
                    <div class="v-step-time num">25/11/2026 - 23:59</div>
                  </div>
                </div>
                <div class="v-timeline-step current">
                  <span class="v-ring"></span>
                  <div>
                    <div class="v-step-label">Bắt đầu thi đấu</div>
                    <div class="v-step-time num">21/11/2026 - 00:00</div>
                  </div>
                </div>
                <div class="v-timeline-step">
                  <span class="v-ring"></span>
                  <div>
                    <div class="v-step-label">Kết thúc thi đấu</div>
                    <div class="v-step-time num">30/11/2026 - 23:59</div>
                  </div>
                </div>
                ${STATE.timelineExpanded ? `
                  <div class="v-timeline-step">
                    <span class="v-ring"></span>
                    <div>
                      <div class="v-step-label">Hạn chót đồng bộ Strava (+72h)</div>
                      <div class="v-step-time num">03/12/2026 - 23:59</div>
                    </div>
                  </div>
                  <div class="v-timeline-step">
                    <span class="v-ring"></span>
                    <div>
                      <div class="v-step-label">BTC chốt kết quả (Finalize)</div>
                      <div class="v-step-time num">04/12/2026 - 12:00</div>
                    </div>
                  </div>
                ` : ''}
              </div>
              <button class="btn text-xs font-bold mt-2" style="color:var(--brand-600);display:inline-flex;align-items:center;gap:4px" data-action="toggle-timeline">
                <span>${STATE.timelineExpanded ? 'Thu gọn' : 'Xem thêm'}</span>
                ${ICONS.chevronDown}
              </button>
            </div>

            <div class="side-card">
              <h3 class="side-card-title">Vận động viên</h3>
              <div class="avatar-stack-row">
                <div class="avatar-stack">
                  ${ATHLETES.slice(0, 6).map(a => renderAvatar(a.initials, 'av-sm')).join('')}
                </div>
                <span class="text-xs font-bold text-muted tabular">+ ${ev.participants - 6} tham gia</span>
              </div>
              <button
                class="btn btn-primary w-full mt-4"
                data-action="go-join-screen"
              >
                ${STATE.joinedEventSlugs.includes(ev.slug) ? 'Đã tham gia · Xem hồ sơ / Đổi đội' : 'Tham gia sự kiện ngay'}
              </button>
            </div>
          </aside>
        </div>
      </div>
    `;
  }

  /* Tab 3: Personal Progress & Activity Audit Log (docs/01 §4, docs/06 §3, docs/07 §3) */
  // view: 'progress' = tiến độ + biểu đồ (có cột phụ) · 'log' = nhật ký & kết quả chấm của tôi (full chiều ngang)
  function renderMyProgressTab(ev, view) {
    if (STATE.role === 'guest') {
      return renderLeaderboardSection(getSelectedBoard());
    }

    const me = ATHLETES.find(a => a.isMe) || ATHLETES[5];
    const kmPct = Math.min(100, Math.round((me.totalKm / STATE.rulesConfig.finishMinKmMale) * 100));
    const dayPct = Math.min(100, Math.round((me.validDays / STATE.rulesConfig.finishMinDays) * 100));
    const maxDayKm = Math.max(...DAILY_BARS.map(x => x.km), 15);

    const countAll = MY_ACTIVITIES.length;
    const countValid = MY_ACTIVITIES.filter(a => a.status === 'valid').length;
    const countReview = MY_ACTIVITIES.filter(a => a.status === 'review').length;
    const countRejected = MY_ACTIVITIES.filter(a => a.status === 'rejected' || a.status === 'duplicate').length;

    const searchQ = STATE.myActivitySearch.trim().toLowerCase();
    const filteredActs = MY_ACTIVITIES.filter(a => {
      if (STATE.myActivityFilter === 'valid' && a.status !== 'valid') return false;
      if (STATE.myActivityFilter === 'review' && a.status !== 'review') return false;
      if (STATE.myActivityFilter === 'rejected' && a.status !== 'rejected' && a.status !== 'duplicate') return false;
      if (searchQ) {
        const hay = `${a.id} ${a.date} ${a.sport} ${a.device} ${a.reasonText} ${(a.reasons || []).join(' ')}`.toLowerCase();
        if (!hay.includes(searchQ)) return false;
      }
      return true;
    }).sort((a, b) => {
      if (STATE.myActivitySort === 'points_desc') return b.pointsKm - a.pointsKm || b.id - a.id;
      if (STATE.myActivitySort === 'dist_desc') return b.distanceKm - a.distanceKm || b.id - a.id;
      return b.id - a.id;
    });

    const pageSize = Number(STATE.myActivityPageSize) || 6;
    const totalItems = filteredActs.length;
    const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
    const curPage = Math.min(Math.max(1, STATE.myActivityPage), totalPages);
    STATE.myActivityPage = curPage;
    const startIdx = (curPage - 1) * pageSize;
    const pagedActs = filteredActs.slice(startIdx, startIdx + pageSize);

    const kpi = (label, value, unit, color) => `
      <div class="act-stat">
        <div class="act-stat-value" ${color ? `style="color:${color}"` : ''}>${value}${unit ? `<small>${unit}</small>` : ''}</div>
        <div class="act-stat-label">${label}</div>
      </div>`;
    const kpiStrip = view === 'log' ? '' : `
      <div class="act-stat-strip" style="--cols:5">
        ${kpi('Km thực hợp lệ', fmtKm(me.totalKm), ' km')}
        ${kpi('Km điểm', fmtKm(me.pointsKm), ' km', 'var(--ok-text)')}
        ${kpi('Ngày hợp lệ', `${me.validDays}/${STATE.rulesConfig.finishMinDays}`, '')}
        ${kpi('Hạng cá nhân', STATE.role === 'blocked' ? '—' : '#6', '')}
        ${kpi('Chờ duyệt', countReview, ' bài', countReview ? 'var(--warn-text)' : '')}
      </div>`;

    return `
      ${kpiStrip}
      <div class="${view === 'log' ? 'act-fullwidth' : 'detail-split'}">
        <div>
          ${view === 'log' ? '' : `
          <!-- Goal Progress Card -->
          <div style="border:1px solid var(--border-light);border-radius:var(--radius-lg);padding:20px;margin-bottom:24px;background:var(--bg-subtle)">
            <div class="flex-between flex-wrap mb-4">
              <div>
                <h2 style="font-size:1.12rem;font-weight:800">Tiến độ hoàn thành của bạn</h2>
                <p class="text-xs text-muted mt-2">
                  Đội hiện tại: <strong>${getTeamName(STATE.myTeamId)}</strong> · Hạng cá nhân tạm tính: <strong class="num">${STATE.role === 'blocked' ? '— (Đang bị chặn)' : '#6'}</strong>
                </p>
              </div>
              <div style="display:flex;gap:8px;flex-wrap:wrap">
                <button class="btn btn-outline" data-action="resync-7days">
                  ${ICONS.refresh}
                  <span>Đồng bộ lại 7 ngày</span>
                </button>
                <button class="btn btn-outline" data-action="open-team-change-modal" ${STATE.role === 'blocked' ? 'disabled' : ''}>
                  Đổi đội
                </button>
              </div>
            </div>

            <div style="display:grid;grid-template-columns:1fr;gap:16px">
              <div>
                <div class="flex-between text-sm mb-2">
                  <span class="font-bold">Quãng đường thực hợp lệ</span>
                  <span class="num"><strong>${fmtKm(me.totalKm)}</strong> / ${STATE.rulesConfig.finishMinKmMale} km (Điểm ×CN: <strong>${fmtKm(me.pointsKm)} km</strong>)</span>
                </div>
                <div class="progress-track"><div class="progress-fill emerald" style="width:${kmPct}%"></div></div>
              </div>
              <div>
                <div class="flex-between text-sm mb-2">
                  <span class="font-bold">Số ngày có hoạt động hợp lệ</span>
                  <span class="num"><strong>${me.validDays}</strong> / ${STATE.rulesConfig.finishMinDays} ngày (Còn thiếu 1 ngày)</span>
                </div>
                <div class="progress-track"><div class="progress-fill" style="width:${dayPct}%"></div></div>
              </div>
            </div>

            <!-- 14-Day Km Chart -->
            <div style="margin-top:22px;padding-top:16px;border-top:1px solid var(--border-light)">
              <div class="flex-between text-xs text-muted">
                <span>Biểu đồ km hợp lệ 14 ngày gần nhất</span>
                <span style="display:inline-flex;align-items:center;gap:6px">
                  <span style="width:10px;height:10px;border-radius:3px;background:var(--brand-600);display:inline-block"></span>
                  Chủ nhật nhân đôi (×2)
                </span>
              </div>
              <div class="daily-chart" aria-label="Biểu đồ km theo ngày">
                ${DAILY_BARS.map(b => {
                  const h = b.km > 0 ? Math.max(12, Math.round((b.km / maxDayKm) * 86)) : 4;
                  return `
                    <div class="day-bar-col" title="Ngày ${b.d}/11: ${b.km} km${b.sun ? ' (CN ×2)' : ''}">
                      <div class="day-bar ${b.sun ? 'sunday' : ''} ${b.km === 0 ? 'empty' : ''}" style="height:${h}px"></div>
                      <span class="mono" style="font-size:0.68rem;color:var(--ink-muted)">${b.d}</span>
                    </div>
                  `;
                }).join('')}
              </div>
            </div>
          </div>

          <div style="margin-bottom:24px">
            <button type="button" class="btn btn-outline" data-event-tab="my-log">Xem nhật ký hoạt động & kết quả chấm ${ICONS.arrowRight}</button>
          </div>
          `}

          ${view === 'progress' ? '' : `
          <!-- Strava Activities Table + Rule Engine Reasons + Pagination -->
          <div class="act-panel">
            <div class="act-panel-toolbar">
              <div class="act-toolbar-top">
                <h3 style="font-size:1.02rem;font-weight:800">Nhật ký hoạt động & Kết quả chấm hợp lệ</h3>
                <div class="seg-tabs" role="tablist" aria-label="Lọc trạng thái hoạt động">
                  <button type="button" class="seg-tab ${STATE.myActivityFilter === 'all' ? 'active' : ''}" data-act-filter="all">
                    <span>Tất cả</span><span class="seg-count">${countAll}</span>
                  </button>
                  <button type="button" class="seg-tab ${STATE.myActivityFilter === 'valid' ? 'active' : ''}" data-act-filter="valid">
                    <span>Hợp lệ</span><span class="seg-count">${countValid}</span>
                  </button>
                  <button type="button" class="seg-tab ${STATE.myActivityFilter === 'review' ? 'active' : ''}" data-act-filter="review">
                    <span>Chờ duyệt</span><span class="seg-count">${countReview}</span>
                  </button>
                  <button type="button" class="seg-tab ${STATE.myActivityFilter === 'rejected' ? 'active' : ''}" data-act-filter="rejected">
                    <span>Loại / Trùng</span><span class="seg-count">${countRejected}</span>
                  </button>
                </div>
              </div>

              <div class="act-controls-row">
                <div class="input-search-wrap" style="min-width:200px;flex:1;max-width:340px">
                  ${ICONS.search}
                  <input
                    id="my-act-search-input"
                    type="search"
                    class="input-field"
                    style="height:36px;font-size:0.82rem"
                    placeholder="Tìm thiết bị, ngày, mã lỗi, #ID..."
                    value="${STATE.myActivitySearch}"
                  />
                </div>

                <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
                  <label for="my-act-sort-select" class="text-xs text-muted">Sắp xếp:</label>
                  <select id="my-act-sort-select" class="page-size-select">
                    <option value="newest" ${STATE.myActivitySort === 'newest' ? 'selected' : ''}>Mới nhất trước</option>
                    <option value="points_desc" ${STATE.myActivitySort === 'points_desc' ? 'selected' : ''}>Km điểm cao nhất</option>
                    <option value="dist_desc" ${STATE.myActivitySort === 'dist_desc' ? 'selected' : ''}>Cự ly thực dài nhất</option>
                  </select>
                </div>
              </div>
            </div>

            ${pagedActs.length === 0 ? `
              <div style="padding:36px 20px;text-align:center">
                <div style="font-weight:700;font-size:0.95rem">Không tìm thấy hoạt động phù hợp</div>
                <p class="text-xs text-muted mt-2 mb-3">Thử xoá từ khoá tìm kiếm hoặc chuyển sang tab Tất cả.</p>
                <button type="button" class="btn btn-outline" data-action="reset-my-act-filters">Xoá bộ lọc</button>
              </div>
            ` : `
              <div class="act-table-wrap">
                <table class="act-table">
                  <thead>
                    <tr>
                      <th>Thời gian & Thiết bị</th>
                      <th style="text-align:right">Cự ly thực</th>
                      <th style="text-align:right">Pace TB</th>
                      <th style="text-align:right">Km điểm</th>
                      <th>Trạng thái & Lý do chấm</th>
                      <th style="text-align:right">Thao tác</th>
                    </tr>
                  </thead>
                  <tbody>
                    ${pagedActs.map(a => {
                      const isBlockedUser = STATE.role === 'blocked';
                      const isMuted = isBlockedUser || a.status === 'rejected' || a.status === 'duplicate';
                      const effectivePoints = isBlockedUser
                        ? 0
                        : a.status === 'review' && STATE.rulesConfig.reviewCounts
                          ? a.distanceKm * a.multiplier
                          : a.pointsKm;

                      let statusBadge = '';
                      if (isBlockedUser) {
                        statusBadge = `<span class="badge badge-danger">${ICONS.ban} Không tính</span>`;
                      } else if (a.status === 'valid') {
                        statusBadge = `<span class="badge badge-ok">${ICONS.check} Hợp lệ</span>`;
                      } else if (a.status === 'review') {
                        statusBadge = `<span class="badge badge-warn">${ICONS.shield} Cần duyệt</span>`;
                      } else if (a.status === 'duplicate') {
                        statusBadge = `<span class="badge badge-neutral">Trùng lặp</span>`;
                      } else {
                        statusBadge = `<span class="badge badge-danger">Loại bỏ</span>`;
                      }

                      return `
                        <tr class="${isMuted ? 'row-muted' : ''}">
                          <td>
                            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">
                              <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
                                <button type="button" class="manage-name-link tabular" style="display:inline;margin:0" data-open-activity="${a.id}" title="Xem chi tiết hoạt động">${a.date}</button>
                                ${a.isSunday ? `<span class="badge badge-blue">CN</span>` : ''}
                                <span class="badge badge-neutral">${a.sport}</span>
                              </div>
                            </div>
                            <div class="text-xs text-muted mt-2" style="margin-top:3px">
                              ${a.device} · <span class="mono">#${a.id}</span>
                            </div>

                            <!-- Compact Metric Strip Visible Only on Mobile (< 720px) -->
                            <div class="act-mobile-metrics">
                              <div>
                                <div class="text-xs text-muted">Cự ly thực</div>
                                <div class="num font-bold">${fmtKm(a.distanceKm)} km</div>
                              </div>
                              <div>
                                <div class="text-xs text-muted">Pace TB</div>
                                <div class="num font-bold">${a.pace}</div>
                              </div>
                              <div>
                                <div class="text-xs text-muted">Km điểm</div>
                                <div class="num font-bold" style="color:${effectivePoints > 0 ? 'var(--ok-text)' : 'var(--ink-muted)'}">
                                  ${effectivePoints > 0 ? `+${fmtKm(effectivePoints)}` : '0.0'} km
                                </div>
                              </div>
                            </div>
                          </td>

                          <td class="act-col-desktop-num" style="text-align:right;white-space:nowrap">
                            <span class="num font-bold" style="color:var(--ink-primary)">${fmtKm(a.distanceKm)} km</span>
                            ${a.countedKm > 0 && a.countedKm < a.distanceKm
                              ? `<div class="text-xs text-muted num">Tính: ${fmtKm(a.countedKm)} km</div>`
                              : ''
                            }
                          </td>

                          <td class="act-col-desktop-num" style="text-align:right;white-space:nowrap">
                            <span class="num" style="color:var(--ink-secondary)">${a.pace}</span>
                          </td>

                          <td class="act-col-desktop-num" style="text-align:right;white-space:nowrap">
                            <div class="num font-bold" style="color:${effectivePoints > 0 ? 'var(--ok-text)' : 'var(--ink-faint)'}">
                              ${effectivePoints > 0 ? `+${fmtKm(effectivePoints)} km` : '0.0 km'}
                            </div>
                            ${a.multiplier > 1 && effectivePoints > 0
                              ? `<span class="badge badge-blue num" style="margin-top:2px">×${a.multiplier}</span>`
                              : ''
                            }
                          </td>

                          <td class="act-td-status" style="max-width:300px">
                            <div style="display:flex;align-items:center;gap:5px;flex-wrap:wrap;margin-bottom:4px">
                              ${statusBadge}
                              ${(a.reasons || []).map(code => `<span class="act-reason-code">${code}</span>`).join('')}
                            </div>
                            <div class="text-xs" style="color:${a.status === 'rejected' ? 'var(--danger-text)' : a.status === 'review' ? 'var(--warn-text)' : 'var(--ink-muted)'};line-height:1.4">
                              ${a.reasonText}
                            </div>
                          </td>

                          <td class="act-td-actions" style="text-align:right;white-space:nowrap">
                            <div style="display:inline-flex;align-items:center;gap:6px">
                              ${a.status === 'review' && !isBlockedUser
                                ? `<button type="button" class="btn btn-outline" style="height:30px;padding:0 10px;font-size:0.75rem" data-explain-activity="${a.id}">Giải trình</button>`
                                : ''
                              }
                              <a
                                href="https://www.strava.com/activities/${a.id}"
                                target="_blank"
                                rel="noopener noreferrer"
                                class="strava-link-btn btn"
                                title="Xem hoạt động gốc trên Strava"
                              >
                                <span>Strava</span>
                                ${ICONS.external}
                              </a>
                            </div>
                          </td>
                        </tr>
                      `;
                    }).join('')}
                  </tbody>
                </table>
              </div>

              <!-- Pagination Footer -->
              <div class="pagination-footer">
                <div class="pagination-meta">
                  <span>
                    Hiển thị <strong class="num" style="color:var(--ink-primary)">${startIdx + 1}–${Math.min(startIdx + pageSize, totalItems)}</strong>
                    trên <strong class="num" style="color:var(--ink-primary)">${totalItems}</strong> hoạt động
                  </span>
                  <select id="my-act-pagesize" class="page-size-select" aria-label="Số dòng mỗi trang">
                    <option value="5" ${pageSize === 5 ? 'selected' : ''}>5 / trang</option>
                    <option value="6" ${pageSize === 6 ? 'selected' : ''}>6 / trang</option>
                    <option value="10" ${pageSize === 10 ? 'selected' : ''}>10 / trang</option>
                    <option value="20" ${pageSize === 20 ? 'selected' : ''}>20 / trang</option>
                  </select>
                </div>

                <div class="pagination-controls" role="navigation" aria-label="Phân trang hoạt động">
                  <button type="button" class="page-btn" data-act-page="${curPage - 1}" ${curPage <= 1 ? 'disabled' : ''} aria-label="Trang trước">
                    ${ICONS.chevronLeft}
                    <span>Trước</span>
                  </button>
                  ${Array.from({ length: totalPages }, (_, i) => i + 1).map(p => `
                    <button type="button" class="page-btn ${p === curPage ? 'active' : ''}" data-act-page="${p}" aria-label="Trang ${p}" ${p === curPage ? 'aria-current="page"' : ''}>
                      ${p}
                    </button>
                  `).join('')}
                  <button type="button" class="page-btn" data-act-page="${curPage + 1}" ${curPage >= totalPages ? 'disabled' : ''} aria-label="Trang sau">
                    <span>Sau</span>
                    ${ICONS.chevronRight}
                  </button>
                </div>
              </div>
            `}
          </div>
          `}
        </div>

        ${view === 'log' ? '' : renderOrganizerSidebar(ev)}
      </div>
    `;
  }

  function renderEventDetailPage() {
    const ev = getSelectedEvent();
    const pillClass = STATE.eventFinalized
      ? 'status-ended'
      : ev.status === 'running'
        ? 'status-running'
        : ev.status === 'grace'
          ? 'status-grace'
          : ev.status === 'upcoming'
            ? 'status-upcoming'
            : 'status-ended';

    return `
      <div>
        <!-- Wide Cityscape + Runners Banner (Image 2 Reference) -->
        <div class="event-hero-banner">
          ${renderHeroArtwork()}
        </div>

        <div class="container">
          <div class="event-detail-card">
            ${renderBlockedUserBanner(ev)}

            <div class="event-top-row">
              <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
                <button class="btn btn-outline" style="padding:5px 10px;font-size:0.78rem" data-action="go-events-list">
                  ${ICONS.chevronLeft}
                  <span>Danh sách giải</span>
                </button>
                <span class="status-pill ${pillClass}">${STATE.eventFinalized ? 'Đã chốt kết quả (Finalized)' : ev.statusText}</span>
              </div>

              <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
                ${ev.status !== 'ended' && !STATE.eventFinalized ? `
                  <button class="btn ${STATE.joinedEventSlugs.includes(ev.slug) ? 'btn-outline' : 'btn-primary'}" data-action="go-join-screen">
                    ${STATE.joinedEventSlugs.includes(ev.slug) ? `${ICONS.check} <span>Đã tham gia · Hồ sơ đăng ký</span>` : `<span>Tham gia sự kiện</span> ${ICONS.arrowRight}`}
                  </button>
                ` : ''}
                <button class="btn btn-outline" data-action="share-event">
                  ${ICONS.share}
                  <span>Chia sẻ</span>
                </button>
              </div>
            </div>

            <h1 class="event-detail-title">${ev.name}</h1>

            <div class="event-inline-meta">
              <span>${ICONS.calendar} <strong class="tabular" style="font-weight:600">${ev.fullRange}</strong></span>
              <span>${ICONS.run} Bộ môn: <strong>Chạy bộ, TrailRun</strong></span>
              <span>${ICONS.chart} Loại hình: <strong>${ev.category}</strong></span>
            </div>

            <!-- Main Event Tabs -->
            <div class="underline-tabs" role="tablist">
              <button class="tab-btn ${STATE.eventTab === 'overview' ? 'active' : ''}" data-event-tab="overview" role="tab">
                Tổng quan
              </button>
              <button class="tab-btn ${STATE.eventTab === 'boards' ? 'active' : ''}" data-event-tab="boards" role="tab">
                Bảng thi đấu
              </button>
              <button class="tab-btn ${STATE.eventTab === 'me' ? 'active' : ''}" data-event-tab="me" role="tab">
                Tiến độ của tôi
              </button>
              <button class="tab-btn ${STATE.eventTab === 'my-log' ? 'active' : ''}" data-event-tab="my-log" role="tab">
                Nhật ký của tôi
              </button>
            </div>

            ${STATE.eventTab === 'overview'
              ? renderOverviewTab(ev)
              : STATE.eventTab === 'boards'
                ? (STATE.boardView === 'list' ? renderBoardsListView(ev) : renderBoardDetailView(ev))
                : renderMyProgressTab(ev, STATE.eventTab === 'my-log' ? 'log' : 'progress')
            }
          </div>
        </div>
      </div>
    `;
  }

  /* ── 8d. Bảng thi đấu & đội (theo từng sự kiện, cấu hình trong trang tạo/sửa) ─ */
  const BOARD_FORMATS = ['Cá nhân', 'Đồng đội', 'Cá nhân mở rộng'];
  const SEX_OPTIONS = [['all', 'Tất cả'], ['M', 'Nam'], ['F', 'Nữ']];
  const cloneData = x => JSON.parse(JSON.stringify(x));

  function sportsLabel(keys) {
    const map = { run: 'Chạy bộ', trail: 'TrailRun', swim: 'Bơi' };
    return (keys && keys.length ? keys : ['run']).map(k => map[k] || k).join(', ');
  }

  function defaultBoardsFor(ev) {
    return [{
      id: 'open-all',
      name: ev ? `Bảng chung · ${ev.code}` : 'Bảng chung',
      sport: ev ? sportsLabel(ev.sports) : 'Chạy bộ',
      format: 'Cá nhân mở rộng',
      sexFilter: 'all',
      goalKm: '',
      goalDays: '',
      participants: ev ? ev.participants : 0
    }];
  }

  // Bảng thi đấu của sự kiện; sự kiện mẫu ĐLPC dùng dữ liệu seed BOARDS
  function eventBoards(ev) {
    if (!ev.boards) ev.boards = ev.slug === OPS_SLUG ? BOARDS : defaultBoardsFor(ev);
    return ev.boards;
  }

  function eventTeams(ev) {
    if (ev.slug === OPS_SLUG) return TEAMS;
    if (!ev.teams) ev.teams = [];
    return ev.teams;
  }

  // Mục tiêu để trống = theo luật hoàn thành (finish_min_km theo giới tính)
  function boardGoalKm(b) {
    if (b.goalKm !== '' && b.goalKm != null) return Number(b.goalKm);
    const r = STATE.rulesConfig;
    return b.sexFilter === 'M' ? r.finishMinKmMale : b.sexFilter === 'F' ? r.finishMinKmFemale : r.finishMinKmDefault;
  }
  const boardGoalDays = b => (b.goalDays !== '' && b.goalDays != null ? Number(b.goalDays) : STATE.rulesConfig.finishMinDays);
  const isTeamBoard = b => b.format === 'Đồng đội';

  function boardRange(ev, b) {
    if (b.range) return b.range;
    const { start, end } = parseEventRange(ev);
    return start ? `${isoToVn(start)} - ${isoToVn(end)}` : ev.dateLabel;
  }

  function renderBoardsEditor() {
    const d = STATE.boardsDraft || { boards: [], teams: [] };
    const hasTeamBoard = d.boards.some(isTeamBoard);
    return `
      <div class="bd-editor">
        <div class="flex-between flex-wrap mb-3" style="gap:8px">
          <div>
            <h2 style="font-size:1.05rem;font-weight:800">Bảng thi đấu</h2>
            <p class="text-xs text-muted" style="margin-top:3px">Mỗi bảng là một BXH riêng: cá nhân (theo giới tính), đồng đội hoặc bảng chung. VĐV chọn/được xếp vào bảng khi tham gia.</p>
          </div>
          <button type="button" class="btn btn-outline" data-board-add>${ICONS.plus}<span>Thêm bảng</span></button>
        </div>

        <div class="bd-list">
          ${d.boards.map((b, i) => `
            <section class="bd-card" data-board-idx="${i}">
              <div class="bd-card-head">
                <span class="bd-num">${i + 1}</span>
                <input class="input-field no-icon bd-name" data-bd-field="name" value="${esc(b.name)}" maxlength="80" placeholder="Tên bảng thi đấu" aria-label="Tên bảng ${i + 1}" />
                <button type="button" class="icon-btn icon-btn-danger" data-board-del="${i}" title="${d.boards.length <= 1 ? 'Cần ít nhất 1 bảng' : 'Xoá bảng'}" aria-label="Xoá bảng" ${d.boards.length <= 1 ? 'disabled' : ''}>${ICONS.ban}</button>
              </div>
              <div class="bd-fields">
                <div class="field-block">
                  <label class="field-label">Hình thức</label>
                  <select class="select-field" data-bd-field="format">${BOARD_FORMATS.map(f => `<option ${f === b.format ? 'selected' : ''}>${f}</option>`).join('')}</select>
                </div>
                <div class="field-block">
                  <label class="field-label">Giới tính</label>
                  <select class="select-field" data-bd-field="sexFilter" ${isTeamBoard(b) ? 'disabled' : ''}>${SEX_OPTIONS.map(([k, l]) => `<option value="${k}" ${b.sexFilter === k ? 'selected' : ''}>${l}</option>`).join('')}</select>
                </div>
                <div class="field-block">
                  <label class="field-label">Mục tiêu (km)</label>
                  <input type="number" min="0" step="1" class="input-field no-icon num" data-bd-field="goalKm" value="${b.goalKm}" placeholder="${isTeamBoard(b) ? 'VD: 800' : 'Theo luật'}" />
                </div>
                <div class="field-block">
                  <label class="field-label">Số ngày hoạt động</label>
                  <input type="number" min="0" step="1" class="input-field no-icon num" data-bd-field="goalDays" value="${b.goalDays}" placeholder="Theo luật" />
                </div>
              </div>
              <p class="field-help" style="margin-top:6px">${isTeamBoard(b) ? 'Bảng đồng đội: xếp theo tổng km điểm của thành viên; cần ít nhất 2 đội.' : 'Để trống mục tiêu/số ngày = dùng luật hoàn thành (finish_min_km, finish_min_days) của sự kiện.'}</p>
            </section>`).join('')}
        </div>

        ${hasTeamBoard ? `
        <div class="bd-teams">
          <div class="flex-between flex-wrap mb-3" style="gap:8px">
            <div>
              <h2 style="font-size:1.05rem;font-weight:800">Đội thi đấu</h2>
              <p class="text-xs text-muted" style="margin-top:3px">Dùng cho bảng đồng đội. VĐV chọn đội trước hạn khoá đội (BR-01).</p>
            </div>
            <button type="button" class="btn btn-outline" data-team-add>${ICONS.plus}<span>Thêm đội</span></button>
          </div>
          ${d.teams.length === 0 ? '<p class="text-sm text-muted">Chưa có đội nào. Thêm tối thiểu 2 đội cho bảng đồng đội.</p>' : `
          <div class="bd-team-list">
            ${d.teams.map((t, i) => `
              <div class="bd-team-row" data-team-idx="${i}">
                <input class="input-field no-icon" data-team-field="name" value="${esc(t.name)}" maxlength="60" placeholder="Tên đội" aria-label="Tên đội ${i + 1}" />
                <input class="input-field no-icon" data-team-field="captain" value="${esc(t.captain || '')}" maxlength="60" placeholder="Đội trưởng" aria-label="Đội trưởng ${i + 1}" />
                <button type="button" class="icon-btn icon-btn-danger" data-team-del="${i}" title="Xoá đội" aria-label="Xoá đội">${ICONS.ban}</button>
              </div>`).join('')}
          </div>`}
        </div>` : ''}
      </div>`;
  }

  /* ── 8. Vận hành từng sự kiện (trong Quản lý sự kiện): duyệt, nghi vấn, chặn, chốt giải ─ */
  // Dữ liệu mẫu (hàng chờ duyệt, nghi vấn, chặn, kháng nghị) thuộc sự kiện này; các sự kiện khác hiển thị trống
  const OPS_SLUG = '50-nam-dlpc-2026';
  const isFinalized = ev => (ev.slug === OPS_SLUG ? STATE.eventFinalized : !!ev.finalized);

  function opsCounts(ev) {
    if (ev.slug !== OPS_SLUG) return { review: 0, suspects: 0, blocks: 0, appeals: 0 };
    return {
      review: REVIEW_QUEUE.filter(r => !r.decision).length,
      suspects: SUSPECT_USERS.filter(s => s.status === 'open').length,
      blocks: ATHLETES.filter(a => a.blocked).length,
      appeals: APPEALS.filter(a => a.status === 'open').length
    };
  }

  function renderOpsHeaderActions(ev) {
    const fin = isFinalized(ev);
    return `
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        <button class="btn btn-outline" data-action="admin-reevaluate-all">${ICONS.refresh}<span>Chấm lại toàn giải</span></button>
        <button class="btn btn-outline" data-action="admin-export-csv">${ICONS.download}<span>Xuất CSV</span></button>
        <button class="btn ${fin ? 'btn-outline' : 'btn-primary'}" data-action="admin-toggle-finalize">${ICONS.lock}<span>${fin ? 'Mở khoá giải' : 'Chốt giải'}</span></button>
      </div>`;
  }

  function renderOpsKpis(ev) {
    const c = opsCounts(ev);
    const has = ev.slug === OPS_SLUG;
    return `
      <div class="admin-kpi-strip">
        <div class="admin-kpi-cell">
          <div class="text-xs text-muted">Strava Rate Limit (toàn hệ thống)</div>
          <div class="num font-bold mt-2" style="font-size:1.15rem">42/200 · 680/2,000</div>
          <div class="text-xs" style="color:var(--ok-text);margin-top:2px">An toàn (21% ngân sách)</div>
        </div>
        <div class="admin-kpi-cell">
          <div class="text-xs text-muted">Webhook Queue (toàn hệ thống)</div>
          <div class="num font-bold mt-2" style="font-size:1.15rem">0 lỗi · 0 tồn</div>
          <div class="text-xs text-muted mt-2">Độ trễ p95: 1.4 giây</div>
        </div>
        <div class="admin-kpi-cell">
          <div class="text-xs text-muted">Hoạt động chờ duyệt</div>
          <div class="num font-bold mt-2" style="font-size:1.15rem;color:${c.review ? 'var(--warn-text)' : 'var(--ink-primary)'}">${c.review} hoạt động</div>
          <div class="text-xs text-muted mt-2">Tín hiệu mềm / Split nhanh</div>
        </div>
        <div class="admin-kpi-cell">
          <div class="text-xs text-muted">User nghi vấn</div>
          <div class="num font-bold mt-2" style="font-size:1.15rem;color:${c.suspects ? 'var(--danger-text)' : 'var(--ink-primary)'}">${c.suspects} hồ sơ mở</div>
          <div class="text-xs text-muted mt-2">Máy gợi ý · Admin quyết định</div>
        </div>
        <div class="admin-kpi-cell">
          <div class="text-xs text-muted">Đang chặn / Kháng nghị mở</div>
          <div class="num font-bold mt-2" style="font-size:1.15rem">${c.blocks} chặn · ${c.appeals} đơn</div>
          <div class="text-xs text-muted mt-2">${has ? 'Audit log bật 100%' : 'Chưa có dữ liệu'}</div>
        </div>
      </div>`;
  }

  function renderOpsPanel(ev, tab) {
    const has = ev.slug === OPS_SLUG;
    const empty = text => `<div class="auth-gate-box"><h3 style="font-size:1rem;font-weight:700">${text}</h3><p class="text-sm text-muted mt-2">Sự kiện này chưa có dữ liệu để xử lý.</p></div>`;
    let body;
    if (tab === 'review') body = has ? renderAdminReviewTab() : empty('Không có hoạt động chờ duyệt');
    else if (tab === 'suspects') body = has ? renderAdminSuspectsTab() : empty('Không có VĐV nghi vấn');
    else if (tab === 'audit') body = renderAuditTab(ev);
    else body = has ? renderAdminBlocksTab() : empty('Không có VĐV bị chặn hoặc kháng nghị');
    return `
      <div id="ops-section">
        ${isFinalized(ev) ? `<div class="manage-notice">Sự kiện đã chốt kết quả (BR-15): webhook mới không làm thay đổi BXH. Mở khoá giải để chấm lại.</div>` : ''}
        ${renderOpsKpis(ev)}
        <p class="ops-hint">${ICONS.shield}<span>Mọi quyết định phê duyệt (duyệt, loại, chặn, gỡ chặn, kháng nghị, chốt giải…) <strong>bắt buộc nhập lý do</strong> và được lưu vào tab <strong>Nhật ký quyết định</strong>.</span></p>
        ${body}
      </div>`;
  }

  /* ── 8a. Quyết định phê duyệt: luôn kèm giải thích + lý do bắt buộc + lưu nhật ký ─ */
  const ADMIN_ACTOR = 'Admin Bảo Ngọc';
  const ACTION_LABELS = {
    override_activity: 'Ghi đè hoạt động',
    clear_suspect: 'Bỏ qua cờ nghi vấn',
    block_user: 'Chặn VĐV',
    unblock_user: 'Gỡ chặn VĐV',
    resolve_appeal: 'Xử lý kháng nghị',
    finalize_event: 'Chốt giải',
    unfinalize_event: 'Mở khoá giải',
    reevaluate_event: 'Chấm lại toàn giải',
    block_event: 'Khoá sự kiện',
    unblock_event: 'Mở khoá sự kiện',
    end_event_early: 'Kết thúc sớm sự kiện'
  };

  const AUDIT_LOG = [
    { id: 1, ts: '28/11/2026 21:15', actor: 'Admin Bảo Ngọc', eventSlug: OPS_SLUG, action: 'block_user', target: 'Hoàng Gia Huy', reason: 'Hoạt động #13609921 đổi môn từ Ride sang Run, tốc độ đỉnh 60s = 34.2 km/h, gắn giày xe đạp b9921.' },
    { id: 2, ts: '27/11/2026 09:40', actor: 'Admin Minh Quân', eventSlug: OPS_SLUG, action: 'override_activity', target: '#1360552190 · Lê Anh Vũ', targetId: 1360552190, result: 'valid', reason: 'Đối chiếu Strava gốc: tuyến chạy trong công viên, nhịp tim tăng đều theo tốc độ, bỏ cờ GPS_JUMPS.' }
  ];

  const curEventSlug = () => STATE.manageFormSlug || OPS_SLUG;
  const pad2 = n => String(n).padStart(2, '0');
  const nowLabel = () => { const d = new Date(); return `${pad2(d.getDate())}/${pad2(d.getMonth() + 1)}/${d.getFullYear()} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`; };

  function logDecision(action, target, reason, extra) {
    AUDIT_LOG.unshift(Object.assign({
      id: Date.now() + Math.random(), ts: nowLabel(), actor: ADMIN_ACTOR,
      eventSlug: curEventSlug(), action, target, reason
    }, extra || {}));
  }

  let pendingDecision = null;

  // cfg: { title, intro, effects[], presets[], confirmLabel, danger, minLen, onConfirm(reason) }
  function openDecisionModal(cfg) {
    pendingDecision = cfg;
    const min = cfg.minLen || 10;
    openModal(`
      <h3 style="font-size:1.15rem;font-weight:800;margin-bottom:6px">${esc(cfg.title)}</h3>
      ${cfg.intro ? `<p class="text-sm" style="margin-bottom:10px;color:var(--ink-secondary)">${cfg.intro}</p>` : ''}
      ${cfg.effects && cfg.effects.length ? `
        <div class="decision-effects">
          <div class="text-xs font-bold" style="margin-bottom:4px">Việc này sẽ xảy ra</div>
          <ul>${cfg.effects.map(t => `<li>${t}</li>`).join('')}</ul>
        </div>` : ''}
      <form id="decision-form" class="form-stack" style="margin-top:12px">
        <div class="field-block">
          <label class="field-label" for="decision-reason">Lý do (bắt buộc, tối thiểu ${min} ký tự, được lưu vào nhật ký quyết định)</label>
          ${cfg.presets && cfg.presets.length ? `<div class="reason-presets">${cfg.presets.map(p => `<button type="button" class="reason-chip" data-reason-preset="${esc(p)}">${esc(p)}</button>`).join('')}</div>` : ''}
          <textarea id="decision-reason" name="reason" class="textarea-field" placeholder="Nêu căn cứ cụ thể: số liệu, đối chiếu, kết luận..."></textarea>
          <span id="decision-error" class="field-error hidden">Vui lòng nhập lý do tối thiểu ${min} ký tự.</span>
        </div>
        <div style="display:flex;justify-content:flex-end;gap:8px">
          <button type="button" class="btn btn-outline" data-action="close-modal">Huỷ</button>
          <button type="submit" class="btn ${cfg.danger ? 'btn-danger' : 'btn-primary'}">${esc(cfg.confirmLabel || 'Xác nhận')}</button>
        </div>
      </form>
    `);
  }

  function applyActivityOverride(actId, val, reason) {
    const act = getActivity(actId);
    if (act) {
      act.status = val;
      act.overrideReason = reason;
      if (val === 'valid') { act.countedKm = act.distanceKm; act.pointsKm = +(act.distanceKm * act.multiplier).toFixed(1); act.reasonText = 'BTC duyệt hợp lệ (ghi đè thủ công).'; }
      else { act.countedKm = 0; act.pointsKm = 0; act.reasonText = 'BTC loại bỏ (ghi đè thủ công).'; }
    }
    const q = REVIEW_QUEUE.find(r => r.activityId === Number(actId));
    if (q) { q.decision = val; q.decisionReason = reason; }
    const ath = act ? getAthlete(act.athleteId) : null;
    logDecision('override_activity', `#${actId}${ath ? ' · ' + ath.name : ''}`, reason, { targetId: Number(actId), result: val });
    showToast(`Override #${actId} -> ${val === 'valid' ? 'Hợp lệ' : 'Từ chối'}`, 'Đã lưu lý do vào nhật ký quyết định và cập nhật điểm.');
  }

  function askOverrideActivity(actId, val) {
    const act = getActivity(actId);
    const ath = act ? getAthlete(act.athleteId) : null;
    const valid = val === 'valid';
    openDecisionModal({
      title: `${valid ? 'Duyệt hợp lệ' : 'Loại bỏ'} hoạt động #${actId}`,
      intro: act ? `${ath ? esc(ath.name) + ' · ' : ''}${fmtKm(act.distanceKm)} km · ${esc(act.pace)} · ${esc(act.dateLabel)}` : '',
      effects: valid
        ? ['Hoạt động được tính vào BXH cá nhân và tổng km đội.', 'Ghi đè kết quả tự động của Rule Engine (BR-14); admin quyết định cuối cùng.', 'VĐV nhìn thấy lý do này trong chi tiết hoạt động.']
        : ['Hoạt động bị loại: km điểm về 0 và trừ khỏi tổng đội.', 'Ghi đè kết quả tự động của Rule Engine (BR-14).', 'VĐV nhìn thấy lý do này và có thể gửi giải trình.'],
      presets: valid
        ? ['Đã đối chiếu Strava gốc, dữ liệu hợp lệ.', 'VĐV giải trình hợp lý, chấp nhận.', 'Cờ do nhiễu GPS, không có dấu hiệu gian lận.']
        : ['Phát hiện dấu hiệu gian lận khi đối chiếu stream.', 'Không đủ điều kiện theo thể lệ giải.', 'Trùng tuyến đường với hoạt động của người khác.'],
      confirmLabel: valid ? 'Duyệt hợp lệ' : 'Loại bỏ hoạt động',
      danger: !valid,
      onConfirm: reason => applyActivityOverride(actId, val, reason)
    });
  }

  function renderAuditTab(ev) {
    const rows = AUDIT_LOG.filter(r => r.eventSlug === ev.slug);
    return `
      <div class="data-table-wrap">
        <table class="data-table">
          <thead><tr><th>Thời gian</th><th>Người thực hiện</th><th>Hành động</th><th>Đối tượng</th><th>Lý do ghi nhận</th></tr></thead>
          <tbody>
            ${rows.length === 0 ? '<tr><td colspan="5" style="text-align:center;padding:32px" class="text-sm text-muted">Chưa có quyết định nào được ghi nhận cho sự kiện này.</td></tr>' : rows.map(r => `
              <tr>
                <td class="text-xs num" style="white-space:nowrap">${esc(r.ts)}</td>
                <td class="text-sm">${esc(r.actor)}</td>
                <td><span class="badge ${r.result === 'rejected' || r.action.startsWith('block') || r.action === 'end_event_early' ? 'badge-danger' : 'badge-neutral'}">${esc(ACTION_LABELS[r.action] || r.action)}</span>${r.result ? `<div class="text-xs text-muted" style="margin-top:3px">→ ${r.result === 'valid' ? 'Hợp lệ' : r.result === 'rejected' ? 'Từ chối' : esc(r.result)}</div>` : ''}</td>
                <td class="text-sm">${esc(r.target)}</td>
                <td class="text-sm" style="max-width:460px;line-height:1.45">${esc(r.reason)}</td>
              </tr>`).join('')}
          </tbody>
        </table>
      </div>`;
  }

  function renderAdminReviewTab() {
    return `
      <div class="data-table-wrap">
        <table class="data-table">
          <thead>
            <tr>
              <th>VĐV / Đội</th>
              <th>Hoạt động</th>
              <th>Cờ nghi vấn & Chỉ số dẫn xuất Streams</th>
              <th>Điểm rủi ro</th>
              <th style="text-align:right">Quyết định Override (BR-14)</th>
            </tr>
          </thead>
          <tbody>
            ${REVIEW_QUEUE.map(item => `
              <tr>
                <td>
                  <div class="font-bold">${item.athleteName}</div>
                  <div class="text-xs text-muted">${item.teamName} · <button type="button" class="manage-name-link mono" style="display:inline;margin:0;font-weight:600" data-open-activity="${item.activityId}">#${item.activityId}</button></div>
                </td>
                <td>
                  <div class="num font-bold">${fmtKm(item.distanceKm)} km · ${item.pace}</div>
                  <div class="text-xs text-muted">${item.date} · ${item.device}</div>
                </td>
                <td>
                  <div style="display:flex;gap:5px;flex-wrap:wrap;margin-bottom:4px">
                    ${item.flags.map(f => `<span class="badge badge-warn">${f}</span>`).join('')}
                  </div>
                  <div class="mono text-xs text-muted">${item.streamMetrics}</div>
                </td>
                <td>
                  <span class="num font-bold" style="color:${item.riskScore >= 50 ? 'var(--danger-text)' : 'var(--warn-text)'}">${item.riskScore} đ</span>
                </td>
                <td style="text-align:right;white-space:nowrap">
                  ${item.decision
                    ? `<span class="badge ${item.decision === 'valid' ? 'badge-ok' : 'badge-danger'}">Đã ghi đè: ${item.decision === 'valid' ? 'Hợp lệ' : 'Từ chối'}</span>${item.decisionReason ? `<div class="text-xs text-muted" style="margin-top:4px;max-width:260px;white-space:normal;text-align:right">Lý do: ${esc(item.decisionReason)}</div>` : ''}`
                    : `
                      <button class="btn btn-outline" style="padding:6px 10px;color:var(--ok-text);border-color:var(--ok-border)" data-override-act="${item.activityId}" data-override-val="valid">Duyệt Hợp lệ</button>
                      <button class="btn btn-outline" style="padding:6px 10px;color:var(--danger-text);border-color:var(--danger-border);margin-left:6px" data-override-act="${item.activityId}" data-override-val="rejected">Loại bỏ</button>
                    `
                  }
                </td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
    `;
  }

  function renderAdminSuspectsTab() {
    return `
      <div class="data-table-wrap">
        <table class="data-table">
          <thead>
            <tr>
              <th>VĐV</th>
              <th>Điểm nghi vấn (Decay 7d)</th>
              <th>Pattern kích hoạt & Phân tích HR/GPS</th>
              <th>Trạng thái</th>
              <th style="text-align:right">Hành động thủ công</th>
            </tr>
          </thead>
          <tbody>
            ${SUSPECT_USERS.map(u => {
              const athleteObj = ATHLETES.find(a => a.id === u.userId);
              const isAlreadyBlocked = athleteObj && athleteObj.blocked;
              return `
                <tr>
                  <td>
                    <div class="font-bold">${u.name}</div>
                    <div class="text-xs text-muted">${u.teamName} · ${u.reviewCount} bài review</div>
                  </td>
                  <td style="min-width:150px">
                    <div class="flex-between text-xs mb-2">
                      <span class="badge ${u.level === 'suspect' ? 'badge-danger' : 'badge-warn'}">${u.level.toUpperCase()}</span>
                      <span class="num font-bold">${u.score} / 100</span>
                    </div>
                    <div class="progress-track" style="height:7px">
                      <div class="progress-fill" style="width:${u.score}%;background:${u.level === 'suspect' ? '#dc2626' : '#d97706'}"></div>
                    </div>
                  </td>
                  <td style="max-width:420px">
                    <div style="display:flex;gap:5px;flex-wrap:wrap;margin-bottom:5px">
                      ${u.patterns.map(p => `<span class="badge badge-neutral">${p}</span>`).join('')}
                    </div>
                    <div class="text-xs text-muted">${u.derivedDetail}</div>
                    <div class="text-xs mt-2" style="color:var(--warn-text)">Lịch sử webhook: ${u.changeHistory}</div>
                  </td>
                  <td>
                    <span class="badge ${isAlreadyBlocked ? 'badge-danger' : u.status === 'cleared' ? 'badge-ok' : 'badge-warn'}">
                      ${isAlreadyBlocked ? 'Đã chặn' : u.status === 'cleared' ? 'Đã bỏ qua (14d)' : 'Chưa xử lý'}
                    </span>
                    ${u.clearReason ? `<div class="text-xs text-muted" style="margin-top:4px;max-width:200px">Lý do: ${esc(u.clearReason)}</div>` : ''}
                  </td>
                  <td style="text-align:right;white-space:nowrap">
                    <button class="btn btn-outline" style="padding:6px 10px" data-clear-suspect="${u.userId}">Bỏ qua 14d</button>
                    ${!isAlreadyBlocked
                      ? `<button class="btn btn-danger" style="padding:6px 12px;margin-left:6px" data-open-block-user="${u.userId}">Chặn VĐV</button>`
                      : ''
                    }
                  </td>
                </tr>
              `;
            }).join('')}
          </tbody>
        </table>
      </div>
    `;
  }

  function renderAdminBlocksTab() {
    const blockedUsers = ATHLETES.filter(a => a.blocked);
    return `
      <div style="display:flex;flex-direction:column;gap:24px">
        <div>
          <h3 style="font-size:1rem;font-weight:800;margin-bottom:10px">Hàng chờ kháng nghị (Quy tắc BR-20: Admin duyệt phải khác Admin đã chặn)</h3>
          <div class="data-table-wrap">
            <table class="data-table">
              <thead>
                <tr>
                  <th>VĐV kháng nghị</th>
                  <th>Nội dung giải trình</th>
                  <th>Người chặn ban đầu</th>
                  <th>Trạng thái</th>
                  <th style="text-align:right">Xử lý (Admin thứ 2: Minh Quân)</th>
                </tr>
              </thead>
              <tbody>
                ${APPEALS.map(ap => `
                  <tr>
                    <td>
                      <div class="font-bold">${ap.athleteName}</div>
                      <div class="text-xs text-muted">${ap.teamName} · Mã: ${ap.reasonCode}</div>
                    </td>
                    <td style="max-width:420px" class="text-sm">"${ap.message}"</td>
                    <td class="text-xs text-muted">${ap.blockedBy}<br/>${ap.createdAt}</td>
                    <td>
                      <span class="badge ${ap.status === 'open' ? 'badge-warn' : ap.status === 'accepted' ? 'badge-ok' : 'badge-danger'}">
                        ${ap.status === 'open' ? 'Đang chờ' : ap.status === 'accepted' ? 'Đã chấp nhận (Gỡ chặn)' : 'Đã từ chối'}
                      </span>
                    </td>
                    <td style="text-align:right;white-space:nowrap">
                      ${ap.status === 'open' ? `
                        <button class="btn btn-outline" style="padding:6px 10px;color:var(--ok-text);border-color:var(--ok-border)" data-resolve-appeal="${ap.id}" data-decision="accepted">Chấp nhận & Gỡ chặn</button>
                        <button class="btn btn-outline" style="padding:6px 10px;color:var(--danger-text);border-color:var(--danger-border);margin-left:6px" data-resolve-appeal="${ap.id}" data-decision="rejected">Từ chối</button>
                      ` : `<span class="text-xs text-muted">Đã lưu nhật ký quyết định${ap.resolveReason ? `<br/>Lý do: ${esc(ap.resolveReason)}` : ''}</span>`}
                    </td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        </div>

        <div>
          <h3 style="font-size:1rem;font-weight:800;margin-bottom:10px">Danh sách tài khoản đang bị chặn (${blockedUsers.length})</h3>
          <div class="data-table-wrap">
            <table class="data-table">
              <thead>
                <tr>
                  <th>VĐV</th>
                  <th>Phạm vi & Mã lý do</th>
                  <th>Ghi chú nội bộ (Chỉ Admin thấy)</th>
                  <th style="text-align:right">Thao tác</th>
                </tr>
              </thead>
              <tbody>
                ${blockedUsers.length === 0 ? `
                  <tr><td colspan="4" class="text-muted text-sm" style="text-align:center;padding:24px">Không có tài khoản nào đang bị chặn.</td></tr>
                ` : blockedUsers.map(b => `
                  <tr>
                    <td>
                      <div class="font-bold">${b.name}</div>
                      <div class="text-xs text-muted">${getTeamName(b.teamId)} · Km bị loại: ${fmtKm(b.pointsKm)} km</div>
                    </td>
                    <td>
                      <span class="badge badge-danger">${b.blockReasonCode || 'RULE_VIOLATION'}</span>
                      <div class="text-xs text-muted mt-2">Phạm vi: ${b.blockScope === 'global' ? 'Mọi sự kiện' : 'Sự kiện này'}</div>
                    </td>
                    <td class="text-xs text-muted" style="max-width:420px">${b.blockInternalReason || 'Vi phạm quy chế giải.'}</td>
                    <td style="text-align:right">
                      <button class="btn btn-outline" style="padding:6px 12px" data-unblock-user="${b.id}">Gỡ chặn & Chấm lại</button>
                    </td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    `;
  }

  function paceStrToSec(str, fallback) {
    const parts = String(str || '').split(':').map(Number);
    if (parts.length === 2 && !Number.isNaN(parts[0]) && !Number.isNaN(parts[1])) {
      return parts[0] * 60 + parts[1];
    }
    return fallback;
  }

  function buildRulesJsonPayload(r) {
    const datesMap = {};
    (r.specialDates || []).forEach(item => {
      if (item.date && Number(item.mult) > 0) {
        datesMap[item.date] = Number(item.mult);
      }
    });
    const weekdayMap = Number(r.sundayMultiplier) !== 1 ? { '0': Number(r.sundayMultiplier) } : {};

    return {
      sports: {
        run: {
          sport_types: ['Run', 'TrailRun'],
          enabled: true,
          pace_min_s: paceStrToSec(r.paceMin, 210),
          pace_max_s: paceStrToSec(r.paceMax, 900),
          min_distance_km: Number(r.minDistanceKm)
        },
        walk: {
          sport_types: ['Walk', 'Hike'],
          enabled: Boolean(r.walkEnabled),
          pace_min_s: paceStrToSec(r.walkPaceMin, 360),
          pace_max_s: paceStrToSec(r.walkPaceMax, 1200),
          min_distance_km: Number(r.walkMinDistanceKm)
        }
      },
      pace_basis: r.paceBasis,
      reject_manual: Boolean(r.rejectManual),
      require_gps: Boolean(r.requireGps),
      allow_trainer: Boolean(r.allowTrainer),
      sync_deadline_hours: Number(r.syncDeadlineHours),
      dedupe: {
        enabled: Boolean(r.dedupeEnabled),
        overlap_ratio: Number(r.dedupeOverlapRatio),
        device_priority: ['garmin', 'coros', 'suunto', 'polar', 'apple watch', 'amazfit']
      },
      split_check: {
        enabled: Boolean(r.splitCheckEnabled),
        fastest_split_pace_s: paceStrToSec(r.fastestSplitPace, 180),
        max_speed_kmh: Number(r.maxSpeedKmh),
        min_split_distance_m: 500
      },
      review_counts: Boolean(r.reviewCounts),
      multipliers: {
        weekday: weekdayMap,
        dates: datesMap
      },
      daily_cap_km: r.dailyCapKm === '' || r.dailyCapKm == null ? null : Number(r.dailyCapKm),
      finish: {
        min_days: Number(r.finishMinDays),
        min_km: {
          M: Number(r.finishMinKmMale),
          F: Number(r.finishMinKmFemale),
          default: Number(r.finishMinKmDefault)
        },
        km_basis: r.finishKmBasis
      },
      wearable_required_above_km: r.wearableRequiredAboveKm === '' || r.wearableRequiredAboveKm == null
        ? null
        : Number(r.wearableRequiredAboveKm),
      anti_cheat: {
        enabled: true,
        fetch_streams: r.fetchStreams,
        hr_policy: { mode: r.hrPolicy, top_n: 10, min_hr_coverage: 0.7 },
        risk_review_threshold: Number(r.riskReviewThreshold),
        risk_priority_threshold: 50
      },
      suspicion: {
        enabled: true,
        watch_at: 30,
        suspect_at: Number(r.suspectThreshold),
        action_on_suspect: r.suspectAction,
        public_display: r.publicBlockedDisplay
      },
      activity_log: {
        visibility: r.activityLogVisibility || 'summary',
        map_hr_cadence: 'owner_and_admin'
      }
    };
  }

  function renderAdminRulesTab() {
    const r = STATE.rulesConfig;
    const jsonPreview = JSON.stringify(buildRulesJsonPayload(r), null, 2);

    return `
      <div class="rules-layout">
        <form id="admin-rules-form" class="rules-panel">
          <!-- Section 1: Bộ môn & Ngưỡng Pace/Cự ly -->
          <div class="rule-section">
            <div class="rule-section-head">
              <div>
                <h3 class="rule-section-title">1. Bộ môn & Ngưỡng hợp lệ (BR-03, BR-04, BR-05)</h3>
                <p class="rule-section-desc">Thiết lập pace hợp lệ, cự ly tối thiểu mỗi bài và cách tính thời gian di chuyển.</p>
              </div>
              <span class="badge badge-blue">sports · pace_basis</span>
            </div>

            <div class="rules-grid-3">
              <div class="field-block">
                <label class="field-label" for="rule-pace-min">Pace chạy nhanh nhất (phút:giây)</label>
                <input id="rule-pace-min" name="paceMin" class="input-field no-icon mono" value="${r.paceMin}" />
                <span class="field-help">UpRace: 03:30 /km (${paceStrToSec(r.paceMin, 210)}s)</span>
              </div>
              <div class="field-block">
                <label class="field-label" for="rule-pace-max">Pace chạy chậm nhất (phút:giây)</label>
                <input id="rule-pace-max" name="paceMax" class="input-field no-icon mono" value="${r.paceMax}" />
                <span class="field-help">UpRace: 15:00 /km (${paceStrToSec(r.paceMax, 900)}s)</span>
              </div>
              <div class="field-block">
                <label class="field-label" for="rule-min-km">Cự ly tối thiểu / bài (km)</label>
                <input id="rule-min-km" name="minDistanceKm" type="number" step="0.5" min="0.5" class="input-field no-icon mono" value="${r.minDistanceKm}" />
                <span class="field-help">Dưới ngưỡng sẽ bị loại TOO_SHORT</span>
              </div>
            </div>

            <div class="boards-grid mt-4">
              <div class="field-block">
                <label class="field-label" for="rule-pace-basis">Cơ sở tính Pace trung bình (pace_basis)</label>
                <select id="rule-pace-basis" name="paceBasis" class="select-field">
                  <option value="moving_time" ${r.paceBasis === 'moving_time' ? 'selected' : ''}>moving_time — Thời gian di chuyển (Chuẩn UpRace)</option>
                  <option value="elapsed_time" ${r.paceBasis === 'elapsed_time' ? 'selected' : ''}>elapsed_time — Tổng thời gian kể cả nghỉ (Chặt hơn)</option>
                </select>
              </div>
              <div class="field-block" style="justify-content:flex-end">
                <label class="toggle-row" style="border:1px solid var(--border-light);border-radius:var(--radius-md);background:var(--bg-surface)">
                  <div>
                    <div class="text-sm font-bold">Cho phép môn Đi bộ (Walk / Hike)</div>
                    <div class="text-xs text-muted">Mở thêm ngưỡng pace riêng cho đi bộ</div>
                  </div>
                  <input type="checkbox" name="walkEnabled" class="toggle-switch" ${r.walkEnabled ? 'checked' : ''} />
                </label>
              </div>
            </div>

            ${r.walkEnabled ? `
              <div class="rules-grid-3 mt-3" style="padding:14px;background:var(--bg-tint);border-radius:var(--radius-md);border:1px solid #dbeafe">
                <div class="field-block">
                  <label class="field-label" for="walk-min">Pace Walk nhanh nhất</label>
                  <input id="walk-min" name="walkPaceMin" class="input-field no-icon mono" value="${r.walkPaceMin}" />
                </div>
                <div class="field-block">
                  <label class="field-label" for="walk-max">Pace Walk chậm nhất</label>
                  <input id="walk-max" name="walkPaceMax" class="input-field no-icon mono" value="${r.walkPaceMax}" />
                </div>
                <div class="field-block">
                  <label class="field-label" for="walk-km">Cự ly Walk tối thiểu (km)</label>
                  <input id="walk-km" name="walkMinDistanceKm" type="number" step="0.5" min="0.5" class="input-field no-icon mono" value="${r.walkMinDistanceKm}" />
                </div>
              </div>
            ` : ''}
          </div>

          <!-- Section 2: Hoàn thành giải, Trần ngày & Nhân hệ số -->
          <div class="rule-section">
            <div class="rule-section-head">
              <div>
                <h3 class="rule-section-title">2. Điều kiện Hoàn thành, Trần ngày & Hệ số điểm (BR-09, BR-10, BR-11)</h3>
                <p class="rule-section-desc">Quyết định trực tiếp huy hiệu Hoàn thành trên BXH và công thức nhân điểm Chủ nhật / ngày lễ.</p>
              </div>
              <span class="badge badge-blue">finish · multipliers</span>
            </div>

            <div class="rules-grid-3">
              <div class="field-block">
                <label class="field-label" for="rule-fin-days">Số ngày hợp lệ tối thiểu</label>
                <input id="rule-fin-days" name="finishMinDays" type="number" min="1" max="365" class="input-field no-icon mono" value="${r.finishMinDays}" />
                <span class="field-help">finish.min_days (vd: 12 ngày)</span>
              </div>
              <div class="field-block">
                <label class="field-label" for="rule-fin-m">Km hoàn thành — Nam (M)</label>
                <input id="rule-fin-m" name="finishMinKmMale" type="number" min="1" step="1" class="input-field no-icon mono" value="${r.finishMinKmMale}" />
                <span class="field-help">finish.min_km.M</span>
              </div>
              <div class="field-block">
                <label class="field-label" for="rule-fin-f">Km hoàn thành — Nữ (F)</label>
                <input id="rule-fin-f" name="finishMinKmFemale" type="number" min="1" step="1" class="input-field no-icon mono" value="${r.finishMinKmFemale}" />
                <span class="field-help">finish.min_km.F</span>
              </div>
            </div>

            <div class=" rules-grid-3 mt-3">
              <div class="field-block">
                <label class="field-label" for="rule-fin-basis">Cơ sở xét Km Hoàn thành (km_basis)</label>
                <select id="rule-fin-basis" name="finishKmBasis" class="select-field">
                  <option value="total_km" ${r.finishKmBasis === 'total_km' ? 'selected' : ''}>total_km — Km thực chạy (Không nhân hệ số)</option>
                  <option value="points_km" ${r.finishKmBasis === 'points_km' ? 'selected' : ''}>points_km — Km điểm (Đã nhân hệ số CN/lễ)</option>
                </select>
              </div>
              <div class="field-block">
                <label class="field-label" for="rule-daily-cap">Giới hạn km tối đa / ngày (daily_cap_km)</label>
                <input id="rule-daily-cap" name="dailyCapKm" type="number" step="0.5" min="1" placeholder="Không giới hạn (null)" class="input-field no-icon mono" value="${r.dailyCapKm}" />
                <span class="field-help">Áp dụng trước khi nhân hệ số ngày</span>
              </div>
              <div class="field-block">
                <label class="field-label" for="rule-sun-mult">Hệ số nhân Chủ nhật (weekday["0"])</label>
                <select id="rule-sun-mult" name="sundayMultiplier" class="select-field mono">
                  <option value="1" ${Number(r.sundayMultiplier) === 1 ? 'selected' : ''}>×1.0 — Không nhân hệ số</option>
                  <option value="1.5" ${Number(r.sundayMultiplier) === 1.5 ? 'selected' : ''}>×1.5 — Nhân rưỡi Chủ nhật</option>
                  <option value="2" ${Number(r.sundayMultiplier) === 2 ? 'selected' : ''}>×2.0 — Nhân đôi Chủ nhật (Chuẩn UpRace)</option>
                  <option value="3" ${Number(r.sundayMultiplier) === 3 ? 'selected' : ''}>×3.0 — Nhân ba Chủ nhật</option>
                </select>
              </div>
            </div>

            <div class="toggles-stack mt-3">
              <label class="toggle-row">
                <div>
                  <div class="text-sm font-bold">Tạm tính hoạt động chờ duyệt vào BXH (review_counts)</div>
                  <div class="text-xs text-muted">Nếu bật: bài gắn cờ Review vẫn cộng km tạm cho tới khi Admin từ chối. Mặc định tắt để chống nhảy hạng ảo.</div>
                </div>
                <input type="checkbox" name="reviewCounts" class="toggle-switch" ${r.reviewCounts ? 'checked' : ''} />
              </label>
            </div>

            <!-- Specific Date Multipliers (multipliers.dates) -->
            <div style="margin-top:16px">
              <div class="flex-between">
                <span class="field-label">Ngày sự kiện nhân hệ số đặc biệt (multipliers.dates)</span>
                <button type="button" class="btn btn-outline" style="padding:5px 10px;font-size:0.76rem" data-action="add-special-date">
                  + Thêm ngày đặc biệt
                </button>
              </div>
              <div class="date-mult-list">
                ${r.specialDates.length === 0
                  ? `<div class="text-xs text-muted" style="padding:8px 0">Chưa cấu hình ngày lễ/khai mạc nhân hệ số riêng.</div>`
                  : r.specialDates.map((sd, idx) => `
                    <div class="date-mult-row">
                      <input type="date" data-sd-idx="${idx}" data-sd-field="date" class="input-field no-icon mono" value="${sd.date}" aria-label="Ngày nhân hệ số" />
                      <input type="number" step="0.5" min="1" max="5" data-sd-idx="${idx}" data-sd-field="mult" class="input-field no-icon mono" value="${sd.mult}" aria-label="Hệ số nhân" />
                      <input type="text" data-sd-idx="${idx}" data-sd-field="note" class="input-field no-icon col-hide-mobile" placeholder="Ghi chú (vd: Ngày khai mạc)" value="${sd.note || ''}" />
                      <button type="button" class="btn btn-outline" style="padding:7px 10px;color:var(--danger-text)" data-remove-sd="${idx}" aria-label="Xoá ngày">Xoá</button>
                    </div>
                  `).join('')
                }
              </div>
            </div>
          </div>

          <!-- Section 3: Thiết bị, GPS, Máy chạy & Dedupe -->
          <div class="rule-section">
            <div class="rule-section-head">
              <div>
                <h3 class="rule-section-title">3. Thiết bị, GPS, Hạn đồng bộ & Khử trùng lặp (BR-06, BR-07, BR-08)</h3>
                <p class="rule-section-desc">Kiểm soát nguồn ghi nhận từ Strava và xử lý khi VĐV đeo 2 thiết bị cùng lúc.</p>
              </div>
              <span class="badge badge-blue">dedupe · wearable</span>
            </div>

            <div class="toggles-stack mb-4">
              <label class="toggle-row">
                <div>
                  <div class="text-sm font-bold">Loại bỏ hoạt động nhập tay (reject_manual)</div>
                  <div class="text-xs text-muted">Từ chối ngay mọi bản ghi manual = true trên Strava</div>
                </div>
                <input type="checkbox" name="rejectManual" class="toggle-switch" ${r.rejectManual ? 'checked' : ''} />
              </label>
              <label class="toggle-row">
                <div>
                  <div class="text-sm font-bold">Bắt buộc có quỹ đạo GPS (require_gps)</div>
                  <div class="text-xs text-muted">Từ chối hoạt động không có summary_polyline (NO_GPS)</div>
                </div>
                <input type="checkbox" name="requireGps" class="toggle-switch" ${r.requireGps ? 'checked' : ''} />
              </label>
              <label class="toggle-row">
                <div>
                  <div class="text-sm font-bold">Cho phép chạy máy trong nhà (allow_trainer / Treadmill)</div>
                  <div class="text-xs text-muted">Nếu bật, nên tắt require_gps hoặc xử lý riêng hoạt động trainer = true</div>
                </div>
                <input type="checkbox" name="allowTrainer" class="toggle-switch" ${r.allowTrainer ? 'checked' : ''} />
              </label>
              <label class="toggle-row">
                <div>
                  <div class="text-sm font-bold">Tự động khử trùng thời gian (dedupe.enabled)</div>
                  <div class="text-xs text-muted">Giữ 1 bài ưu tiên Đồng hồ (Garmin/COROS/Suunto/Apple) &gt; App điện thoại</div>
                </div>
                <input type="checkbox" name="dedupeEnabled" class="toggle-switch" ${r.dedupeEnabled ? 'checked' : ''} />
              </label>
            </div>

            <div class="rules-grid-3">
              <div class="field-block">
                <label class="field-label" for="rule-sync-h">Hạn đồng bộ tối đa (giờ)</label>
                <input id="rule-sync-h" name="syncDeadlineHours" type="number" min="6" max="336" class="input-field no-icon mono" value="${r.syncDeadlineHours}" />
                <span class="field-help">Quá hạn bị loại LATE_SYNC (Chuẩn 72h)</span>
              </div>
              <div class="field-block">
                <label class="field-label" for="rule-overlap">Tỷ lệ chồng lấn Dedupe (0.1 - 1.0)</label>
                <input id="rule-overlap" name="dedupeOverlapRatio" type="number" step="0.05" min="0.1" max="1.0" class="input-field no-icon mono" value="${r.dedupeOverlapRatio}" />
                <span class="field-help">Mặc định 0.5 (Chồng ≥ 50% thời lượng)</span>
              </div>
              <div class="field-block">
                <label class="field-label" for="rule-wearable-km">Ngưỡng tổng km bắt buộc đồng hồ</label>
                <input id="rule-wearable-km" name="wearableRequiredAboveKm" type="number" step="50" min="50" placeholder="Bỏ trống = Tắt" class="input-field no-icon mono" value="${r.wearableRequiredAboveKm}" />
                <span class="field-help">wearable_required_above_km (vd: 500 km)</span>
              </div>
            </div>
          </div>

          <!-- Section 4: Chống gian lận Streams, Split & Giám sát User -->
          <div class="rule-section">
            <div class="rule-section-head">
              <div>
                <h3 class="rule-section-title">4. Anti-Cheat Streams, Split & Hiển thị Chặn (docs/09 & docs/10)</h3>
                <p class="rule-section-desc">Ngưỡng gắn cờ split bất thường, tiết kiệm quota Strava Streams và quyền riêng tư khi chặn.</p>
              </div>
              <span class="badge badge-blue">anti_cheat · suspicion</span>
            </div>

            <div class="rules-grid-3">
              <div class="field-block">
                <label class="field-label" for="rule-split-pace">Split 1km nhanh nhất (split_check)</label>
                <input id="rule-split-pace" name="fastestSplitPace" class="input-field no-icon mono" value="${r.fastestSplitPace}" />
                <span class="field-help">Nhanh hơn ${r.fastestSplitPace}/km -&gt; cờ SPLIT_TOO_FAST</span>
              </div>
              <div class="field-block">
                <label class="field-label" for="rule-max-spd">Tốc độ tức thời tối đa (km/h)</label>
                <input id="rule-max-spd" name="maxSpeedKmh" type="number" min="15" max="45" class="input-field no-icon mono" value="${r.maxSpeedKmh}" />
                <span class="field-help">Vượt ngưỡng -&gt; cờ MAX_SPEED</span>
              </div>
              <div class="field-block">
                <label class="field-label" for="rule-streams">Chế độ gọi Strava Streams API</label>
                <select id="rule-streams" name="fetchStreams" class="select-field">
                  <option value="always" ${r.fetchStreams === 'always' ? 'selected' : ''}>always — Mọi bài qua luật cứng</option>
                  <option value="on_risk" ${r.fetchStreams === 'on_risk' ? 'selected' : ''}>on_risk — Chỉ khi Top 20 / &gt;15km / nghi vấn</option>
                </select>
                <span class="field-help">Bật on_risk khi dùng &gt; 80% quota Strava</span>
              </div>
            </div>

            <div class="boards-grid mt-3">
              <div class="field-block">
                <label class="field-label" for="rule-hr-mode">Chính sách Nhịp tim (anti_cheat.hr_policy)</label>
                <select id="rule-hr-mode" name="hrPolicy" class="select-field">
                  <option value="top_n" ${r.hrPolicy === 'top_n' ? 'selected' : ''}>top_n — Top 10 / tranh giải bắt buộc HR ≥ 70%</option>
                  <option value="threshold" ${r.hrPolicy === 'threshold' ? 'selected' : ''}>threshold — Bắt buộc khi chạy &gt; 15 km/ngày</option>
                  <option value="all" ${r.hrPolicy === 'all' ? 'selected' : ''}>all — Mọi hoạt động bắt buộc có HR</option>
                  <option value="off" ${r.hrPolicy === 'off' ? 'selected' : ''}>off — HR chỉ làm tín hiệu mềm</option>
                </select>
              </div>
              <div class="field-block">
                <label class="field-label" for="rule-suspect-act">Tác động tự động khi user ≥ ${r.suspectThreshold}đ (Suspect)</label>
                <select id="rule-suspect-act" name="suspectAction" class="select-field">
                  <option value="flag_only" ${r.suspectAction === 'flag_only' ? 'selected' : ''}>flag_only — Chỉ gắn cờ báo Admin</option>
                  <option value="hold_new" ${r.suspectAction === 'hold_new' ? 'selected' : ''}>hold_new — Tạm giữ bài mới ở Review chờ duyệt</option>
                </select>
              </div>
              <div class="field-block">
                <label class="field-label" for="rule-risk-th">Ngưỡng điểm bài vào Review / User Suspect</label>
                <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px">
                  <input id="rule-risk-th" name="riskReviewThreshold" type="number" min="10" max="80" class="input-field no-icon mono" value="${r.riskReviewThreshold}" title="Ngưỡng điểm rủi ro hoạt động" />
                  <input name="suspectThreshold" type="number" min="40" max="95" class="input-field no-icon mono" value="${r.suspectThreshold}" title="Ngưỡng điểm nghi vấn cấp VĐV" />
                </div>
                <span class="field-help">Bài ≥ ${r.riskReviewThreshold}đ -&gt; Review · VĐV ≥ ${r.suspectThreshold}đ -&gt; Suspect</span>
              </div>
              <div class="field-block">
                <label class="field-label" for="rule-pub-blk">Hiển thị tài khoản bị chặn trên BXH (public_display)</label>
                <select id="rule-pub-blk" name="publicBlockedDisplay" class="select-field">
                  <option value="badge" ${r.publicBlockedDisplay === 'badge' ? 'selected' : ''}>badge — Hiện dòng mờ cuối BXH + nhãn "Đã bị chặn"</option>
                  <option value="hidden" ${r.publicBlockedDisplay === 'hidden' ? 'selected' : ''}>hidden — Ẩn hoàn toàn khỏi BXH công khai (CLB nhỏ)</option>
                </select>
              </div>
              <div class="field-block">
                <label class="field-label" for="rule-act-log">Nhật ký hoạt động công khai trong CLB (activity_log.visibility)</label>
                <select id="rule-act-log" name="activityLogVisibility" class="select-field">
                  <option value="off" ${r.activityLogVisibility === 'off' ? 'selected' : ''}>off — Tắt: thành viên chỉ xem hoạt động của chính mình</option>
                  <option value="summary" ${r.activityLogVisibility === 'summary' ? 'selected' : ''}>summary — Mọi thành viên xem chỉ số tổng hợp (khuyến nghị)</option>
                  <option value="full" ${r.activityLogVisibility === 'full' ? 'selected' : ''}>full — Thêm pace/splits từng km (rủi ro điều khoản Strava cao hơn)</option>
                </select>
                <span class="field-help">Bản đồ, nhịp tim, cadence luôn chỉ chủ hoạt động và BTC xem được.</span>
              </div>
            </div>

            <div style="margin-top:22px;padding-top:18px;border-top:1px solid var(--border-subtle);display:flex;flex-wrap:wrap;justify-content:space-between;gap:10px">
              <button type="button" class="btn btn-outline" data-action="reset-rules-default">
                Khôi phục mặc định UpRace
              </button>
              <span class="text-xs text-muted" style="align-self:center">Luật được lưu cùng sự kiện khi bấm nút lưu ở cuối trang.</span>
            </div>
          </div>
        </form>

        <!-- Sticky Live JSON Schema Preview (Validated via Zod on Worker) -->
        <aside class="json-preview-card">
          <div class="flex-between mb-3">
            <div>
              <div style="font-size:0.86rem;font-weight:700;color:#ffffff">events.rules_json</div>
              <div style="font-size:0.72rem;color:#94a3b8">Zod-validated D1 payload</div>
            </div>
            <button type="button" class="sim-pill" data-action="copy-rules-json">Sao chép JSON</button>
          </div>
          <pre id="rules-json-live-pre" class="json-code-pre">${jsonPreview}</pre>
          <div style="margin-top:12px;font-size:0.74rem;color:#94a3b8;line-height:1.45">
            Khi lưu sự kiện, Worker cập nhật <code class="mono" style="color:#93c5fd">events.rules_json</code>, ghi <code class="mono" style="color:#93c5fd">audit_logs</code>; nếu sự kiện đã có VĐV thì chạy lại hàm thuần <code class="mono" style="color:#93c5fd">evaluate()</code> cho toàn bộ VĐV.
          </div>
        </aside>
      </div>
    `;
  }

  /* ── 8b. Page 4: Quản lý sự kiện (BTC — CRUD + xuất bản) ──────────────── */
  const MOCK_TODAY = '2026-11-29';
  const CATEGORIES = ['Thử thách tích luỹ', 'Thi đấu đồng đội', 'Thi đấu cự ly'];
  const SPORT_OPTIONS = [
    { key: 'run', label: 'Chạy bộ (Run)' },
    { key: 'trail', label: 'Chạy địa hình (Trail)' },
    { key: 'swim', label: 'Bơi (Swim)' }
  ];
  const STATUS_META = {
    draft: { text: 'Bản nháp', cls: 'badge-neutral' },
    upcoming: { text: 'Sắp diễn ra', cls: 'badge-blue' },
    running: { text: 'Đang diễn ra', cls: 'badge-ok' },
    grace: { text: 'Ân hạn đồng bộ', cls: 'badge-warn' },
    ended: { text: 'Đã kết thúc', cls: 'badge-neutral' },
    blocked: { text: 'Đã khoá', cls: 'badge-danger' }
  };

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  function slugify(s) {
    return String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/gi, 'd')
      .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'su-kien';
  }

  function uniqueSlug(base) {
    let s = base, i = 2;
    while (EVENTS.some(e => e.slug === s)) s = `${base}-${i++}`;
    return s;
  }

  function uniqueCode(base) {
    let c = base, i = 2;
    while (EVENTS.some(e => e.code === c)) c = `${base}${i++}`;
    return c;
  }

  const isoToVn = iso => iso.split('-').reverse().join('/');

  // "21/11/2026 - 00:00 đến 30/11/2026 - 23:59" -> { start:'2026-11-21', end:'2026-11-30' }
  function parseEventRange(ev) {
    const m = String(ev.fullRange || '').match(/(\d{2})\/(\d{2})\/(\d{4}).*?(\d{2})\/(\d{2})\/(\d{4})/);
    return m ? { start: `${m[3]}-${m[2]}-${m[1]}`, end: `${m[6]}-${m[5]}-${m[4]}` } : { start: '', end: '' };
  }

  function applyAutoStatus(ev) {
    const { start, end } = parseEventRange(ev);
    if (start > MOCK_TODAY) ev.status = 'upcoming';
    else if (end >= MOCK_TODAY) ev.status = 'running';
    else ev.status = 'ended';
    ev.statusText = STATUS_META[ev.status].text;
  }

  function iconBtn(attr, slug, icon, label, danger) {
    return `<button type="button" class="icon-btn${danger ? ' icon-btn-danger' : ''}" ${attr}="${slug}" title="${label}" aria-label="${label}">${icon}</button>`;
  }

  function fmtRangeShort(ev) {
    const { start, end } = parseEventRange(ev);
    if (!start) return esc(ev.fullRange);
    const [sy, sm, sd] = start.split('-');
    const [ey, em, ed] = end.split('-');
    const left = sy === ey ? `${sd}/${sm}` : `${sd}/${sm}/${sy}`;
    return `${left} → ${ed}/${em}/${ey}`;
  }

  function renderManageEventsPage() {
    const q = STATE.manageSearch.trim().toLowerCase();
    const matchQ = e => !q || e.name.toLowerCase().includes(q) || e.code.toLowerCase().includes(q);
    const rows = EVENTS.filter(e => matchQ(e) && (STATE.manageStatus === 'all' || e.status === STATE.manageStatus));
    const countOf = st => EVENTS.filter(e => matchQ(e) && (st === 'all' || e.status === st)).length;
    const runningCount = EVENTS.filter(e => e.status === 'running').length;
    const filterKeys = ['all', 'running', 'upcoming', 'grace', 'ended', 'draft', 'blocked'];

    return `
      <div class="container" style="padding-top:24px">
        <div class="manage-head">
          <div>
            <h1 class="manage-title">Quản lý sự kiện</h1>
            <p class="text-sm text-muted">${EVENTS.length} sự kiện · ${runningCount} đang diễn ra</p>
          </div>
          <button class="btn btn-primary" data-action="manage-create">
            ${ICONS.plus}
            <span>Tạo sự kiện</span>
          </button>
        </div>

        <div class="manage-toolbar">
          <div class="input-search-wrap manage-search">
            ${ICONS.search}
            <input id="manage-search-input" type="search" class="input-field" placeholder="Tìm theo tên hoặc mã sự kiện..." value="${esc(STATE.manageSearch)}" />
          </div>
        </div>

        <div class="underline-tabs" role="tablist" aria-label="Lọc theo trạng thái">
          ${filterKeys.map(k => `
            <button type="button" role="tab" class="tab-btn ${STATE.manageStatus === k ? 'active' : ''}" data-manage-filter="${k}">
              ${k === 'all' ? 'Tất cả' : STATUS_META[k].text} <span class="tab-count">${countOf(k)}</span>
            </button>`).join('')}
        </div>

        <div class="data-table-wrap">
          <table class="data-table manage-table">
            <thead>
              <tr>
                <th>Sự kiện</th>
                <th>Thời gian</th>
                <th>Trạng thái</th>
                <th style="text-align:right">VĐV · Km</th>
                <th style="text-align:right">Thao tác</th>
              </tr>
            </thead>
            <tbody>
              ${rows.length === 0 ? `
                <tr><td colspan="5" style="text-align:center;padding:36px">
                  <div class="text-sm text-muted mb-2">Không có sự kiện phù hợp.</div>
                  <button class="btn btn-outline" data-action="manage-reset-filters">Xoá bộ lọc</button>
                </td></tr>
              ` : rows.map(ev => {
                const meta = STATUS_META[ev.status] || STATUS_META.ended;
                const isPub = ev.published !== false;
                const isBlocked = ev.status === 'blocked';
                const isEnded = ev.status === 'ended';
                const canRunOps = !isBlocked && !isEnded && ev.status !== 'draft';
                const rel = ev.dateLabel && !ev.dateLabel.includes('/') ? ev.dateLabel : '';
                const visible = isPub && !isBlocked ? (ev.featured ? 'Công khai · Nổi bật' : 'Công khai') : 'Ẩn khỏi công khai';
                return `
                  <tr>
                    <td class="manage-col-name">
                      <button type="button" class="manage-name-link" data-manage-edit="${ev.slug}">${esc(ev.name)}</button>
                      <div class="text-xs text-muted"><span class="mono">${esc(ev.code)}</span> · ${esc(ev.category)} · ${eventBoards(ev).length} bảng</div>
                    </td>
                    <td style="white-space:nowrap">
                      <div class="text-sm num">${fmtRangeShort(ev)}</div>
                      ${rel ? `<div class="text-xs text-muted">${esc(rel)}</div>` : ''}
                    </td>
                    <td>
                      <span class="badge ${meta.cls}">${meta.text}</span>
                      <div class="text-xs text-muted mt-2">${visible}${isEnded && ev.expiredEarly ? ' · Kết thúc sớm' : ''}</div>
                      ${isBlocked && ev.blockedReason ? `<div class="text-xs mt-2" style="color:var(--danger-text);max-width:220px">${esc(ev.blockedReason)}</div>` : ''}
                    </td>
                    <td style="text-align:right">
                      <div class="num font-bold">${fmtInt(ev.participants)}</div>
                      <div class="text-xs text-muted num">${fmtKm(ev.totalKm)} km</div>
                    </td>
                    <td>
                      <div class="manage-actions">
                        ${iconBtn('data-manage-edit', ev.slug, ICONS.edit, 'Sửa sự kiện')}
                        ${iconBtn('data-manage-rules', ev.slug, ICONS.sliders, 'Cấu hình luật')}
                        ${ev.status !== 'draft' ? iconBtn('data-manage-ops', ev.slug, ICONS.shield, 'Duyệt hoạt động & giám sát') : ''}
                        ${!isBlocked && !isEnded ? iconBtn('data-manage-publish', ev.slug, isPub ? ICONS.eyeOff : ICONS.eye, isPub ? 'Gỡ xuất bản' : 'Xuất bản') : ''}
                        ${iconBtn('data-manage-dup', ev.slug, ICONS.copy, 'Nhân bản')}
                        ${isBlocked ? iconBtn('data-manage-unblock', ev.slug, ICONS.unlock, 'Mở khoá') : ''}
                        ${canRunOps ? iconBtn('data-manage-block', ev.slug, ICONS.lock, 'Khoá sự kiện', true) : ''}
                        ${canRunOps ? iconBtn('data-manage-expire', ev.slug, ICONS.stop, 'Kết thúc sớm', true) : ''}
                      </div>
                    </td>
                  </tr>
                `;
              }).join('')}
            </tbody>
          </table>
        </div>
      </div>
    `;
  }

  function renderEventFormPage() {
    const slug = STATE.manageFormSlug;
    const ev = slug ? EVENTS.find(x => x.slug === slug) : null;
    let range = ev ? parseEventRange(ev) : { start: MOCK_TODAY, end: '' };
    let d = ev || { name: '', code: '', category: CATEGORIES[0], organizer: 'BTC CLB', description: '', sports: ['run'], featured: false, published: false };
    let isPub = d.published !== false && !!ev;
    const dr = STATE.manageDraft && STATE.manageDraft.slug === (slug || '') ? STATE.manageDraft : null;
    if (dr) {
      d = Object.assign({}, d, { name: dr.name, code: dr.code, category: dr.category, organizer: dr.organizer, description: dr.description, sports: dr.sports, featured: dr.featured });
      range = { start: dr.start, end: dr.end };
      if (dr.publish !== null) isPub = dr.publish;
    }
    const locked = ev && (ev.status === 'blocked' || ev.status === 'ended');
    const meta = ev ? (STATUS_META[ev.status] || STATUS_META.ended) : STATUS_META.draft;
    const showOps = !!ev && ev.status !== 'draft';
    if (!showOps && !['info', 'boards', 'rules'].includes(STATE.manageFormTab)) STATE.manageFormTab = 'info';
    const tab = STATE.manageFormTab;
    const oc = ev ? opsCounts(ev) : { review: 0, suspects: 0, blocks: 0, appeals: 0 };
    const opsTabs = !showOps ? '' : `
          <button type="button" role="tab" class="tab-btn ${tab === 'review' ? 'active' : ''}" data-form-tab="review">Duyệt hoạt động <span class="tab-count">${oc.review}</span></button>
          <button type="button" role="tab" class="tab-btn ${tab === 'suspects' ? 'active' : ''}" data-form-tab="suspects">Giám sát nghi vấn <span class="tab-count">${oc.suspects}</span></button>
          <button type="button" role="tab" class="tab-btn ${tab === 'blocks' ? 'active' : ''}" data-form-tab="blocks">Chặn & kháng nghị <span class="tab-count">${oc.blocks + oc.appeals}</span></button>
          <button type="button" role="tab" class="tab-btn ${tab === 'audit' ? 'active' : ''}" data-form-tab="audit">Nhật ký quyết định <span class="tab-count">${AUDIT_LOG.filter(r => r.eventSlug === ev.slug).length}</span></button>`;
    const days = range.start && range.end && range.end >= range.start
      ? Math.round((new Date(range.end) - new Date(range.start)) / 86400000) + 1 : null;

    return `
      <div class="container" style="padding-top:20px">
        <button type="button" class="manage-back" data-action="manage-back">${ICONS.chevronLeft}<span>Quản lý sự kiện</span></button>
        <div class="manage-head" style="margin-top:8px">
          <div>
            <h1 class="manage-title">${ev ? esc(ev.name) : 'Tạo sự kiện mới'}</h1>
            <p class="text-sm text-muted">${ev ? `<span class="mono">${esc(ev.code)}</span> · ` : ''}Thông tin, bảng thi đấu và luật chấm điểm được lưu cùng nhau.</p>
          </div>
          <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">
            <span class="badge ${meta.cls}">${meta.text}</span>
            ${showOps ? renderOpsHeaderActions(ev) : ''}
          </div>
        </div>
        ${locked ? `<div class="manage-notice">Sự kiện ${ev.status === 'blocked' ? 'đang bị khoá' : 'đã kết thúc'}: không thể xuất bản lại hoặc đổi trạng thái từ form này.</div>` : ''}

        <div class="underline-tabs" role="tablist">
          <button type="button" role="tab" class="tab-btn ${tab === 'info' ? 'active' : ''}" data-form-tab="info">Thông tin sự kiện</button>
          <button type="button" role="tab" class="tab-btn ${tab === 'boards' ? 'active' : ''}" data-form-tab="boards">Bảng thi đấu <span class="tab-count">${(STATE.boardsDraft ? STATE.boardsDraft.boards : []).length}</span></button>
          <button type="button" role="tab" class="tab-btn ${tab === 'rules' ? 'active' : ''}" data-form-tab="rules">Cấu hình luật <span class="tab-count">rules_json</span></button>
          ${opsTabs}
        </div>

        <form id="event-form" data-slug="${esc(slug || '')}" class="${tab === 'info' ? '' : 'hidden'}" novalidate>
          <div class="ef-grid">
            <div class="ef-main">
              <section class="ef-card">
                <h2 class="ef-card-title">Thông tin cơ bản</h2>
                <div class="form-stack">
                  <div class="field-block">
                    <label class="field-label" for="ef-name">Tên sự kiện</label>
                    <input id="ef-name" name="name" class="input-field no-icon" value="${esc(d.name)}" maxlength="120" placeholder="VD: Chào Tháng 12 - Cùng nhau giữ lửa đường dài" />
                  </div>
                  <div class="ef-row-2">
                    <div class="field-block">
                      <label class="field-label" for="ef-code">Mã sự kiện</label>
                      <input id="ef-code" name="code" class="input-field no-icon mono" value="${esc(d.code)}" maxlength="12" placeholder="VD: DEC26" ${ev ? 'readonly' : ''} />
                      <span class="field-help">${ev ? 'Không đổi được sau khi tạo' : '3–12 ký tự chữ hoa, số, gạch ngang'}</span>
                    </div>
                    <div class="field-block">
                      <label class="field-label" for="ef-cat">Thể loại</label>
                      <select id="ef-cat" name="category" class="select-field">
                        ${CATEGORIES.map(c => `<option ${c === d.category ? 'selected' : ''}>${c}</option>`).join('')}
                      </select>
                    </div>
                  </div>
                  <div class="field-block">
                    <label class="field-label" for="ef-org">Đơn vị tổ chức</label>
                    <input id="ef-org" name="organizer" class="input-field no-icon" value="${esc(d.organizer)}" />
                  </div>
                  <div class="field-block">
                    <label class="field-label" for="ef-desc">Mô tả</label>
                    <textarea id="ef-desc" name="description" class="textarea-field" placeholder="Thể lệ ngắn gọn, mục tiêu, cách tính điểm...">${esc(d.description)}</textarea>
                  </div>
                </div>
              </section>

              <section class="ef-card">
                <h2 class="ef-card-title">Thời gian & bộ môn</h2>
                <div class="form-stack">
                  <div class="ef-row-2">
                    <div class="field-block">
                      <label class="field-label" for="ef-start">Bắt đầu (00:00)</label>
                      <input id="ef-start" name="start" type="date" class="input-field no-icon" value="${range.start}" />
                    </div>
                    <div class="field-block">
                      <label class="field-label" for="ef-end">Kết thúc (23:59)</label>
                      <input id="ef-end" name="end" type="date" class="input-field no-icon" value="${range.end}" />
                    </div>
                  </div>
                  ${days ? `<p class="field-help" style="margin-top:-4px">Thời lượng ${days} ngày</p>` : ''}
                  <div class="field-block">
                    <span class="field-label">Bộ môn hợp lệ</span>
                    <div class="sport-chips">
                      ${SPORT_OPTIONS.map(s => `
                        <label class="sport-chip">
                          <input type="checkbox" name="sport" value="${s.key}" ${d.sports.includes(s.key) ? 'checked' : ''} />
                          <span>${s.label}</span>
                        </label>`).join('')}
                    </div>
                  </div>
                </div>
              </section>
            </div>

            <aside class="ef-side">
              <section class="ef-card">
                <h2 class="ef-card-title">Hiển thị</h2>
                ${locked ? '<input type="hidden" name="publish" value="keep" /><p class="text-xs text-muted">Trạng thái xuất bản bị khoá cho sự kiện này.</p>' : `
                <label class="toggle-row ef-toggle">
                  <div>
                    <div class="text-sm font-bold">Xuất bản ngay khi lưu</div>
                    <div class="text-xs text-muted">Tắt = Bản nháp, chỉ BTC thấy</div>
                  </div>
                  <input type="checkbox" name="publish" class="toggle-switch" ${isPub ? 'checked' : ''} />
                </label>`}
                <label class="toggle-row ef-toggle">
                  <div>
                    <div class="text-sm font-bold">Sự kiện nổi bật</div>
                    <div class="text-xs text-muted">Hiện ở đầu trang Sự kiện (khi đã xuất bản)</div>
                  </div>
                  <input type="checkbox" name="featured" class="toggle-switch" ${d.featured ? 'checked' : ''} />
                </label>
              </section>
              <section class="ef-card ef-tip">
                <h2 class="ef-card-title">Luật chấm điểm</h2>
                <p class="text-xs text-muted">Mỗi sự kiện có bộ luật riêng, bắt đầu từ mặc định UpRace. Chỉnh ở tab <strong>Cấu hình luật</strong>, rồi lưu cùng sự kiện.</p>
                <button type="button" class="btn btn-outline" style="margin-top:10px" data-form-tab="rules">${ICONS.sliders}<span>Mở cấu hình luật</span></button>
              </section>
            </aside>
          </div>
        </form>

        <div id="boards-section" class="${tab === 'boards' ? '' : 'hidden'}">
          ${renderBoardsEditor()}
        </div>

        <div id="rules-section" class="${tab === 'rules' ? '' : 'hidden'}">
          ${renderAdminRulesTab()}
        </div>

        ${['review', 'suspects', 'blocks', 'audit'].includes(tab) ? renderOpsPanel(ev, tab) : ''}

        ${tab === 'info' || tab === 'boards' || tab === 'rules' ? `
        <div class="action-bar">
          <span id="ef-error" class="field-error hidden" style="margin:0"></span>
          <div class="action-bar-btns">
            <button type="button" class="btn btn-outline" data-action="manage-back">Huỷ</button>
            <button type="submit" form="event-form" class="btn btn-primary">${ICONS.check}<span>${ev ? 'Lưu sự kiện, bảng & luật' : 'Tạo sự kiện'}</span></button>
          </div>
        </div>` : ''}
      </div>
    `;
  }

  function openBlockEventModal(slug) {
    const ev = EVENTS.find(x => x.slug === slug);
    if (!ev) return;
    openModal(`
      <h3 style="font-size:1.15rem;font-weight:800;margin-bottom:6px">Khoá sự kiện ${esc(ev.code)}</h3>
      <p class="text-xs text-muted mb-4">Sự kiện bị ẩn khỏi trang công khai, ngừng nhận webhook Strava và đóng băng BXH hiện tại. Có thể mở khoá lại bất kỳ lúc nào.</p>
      <form id="block-event-form" data-slug="${ev.slug}" class="form-stack">
        <div class="field-block">
          <label class="field-label" for="be-reason">Lý do khoá (lưu audit_logs, tối thiểu 10 ký tự)</label>
          <textarea id="be-reason" name="reason" class="textarea-field" placeholder="VD: Phát hiện sai thể lệ, tạm dừng để rà soát..."></textarea>
          <span id="be-error" class="field-error hidden">Vui lòng nhập lý do tối thiểu 10 ký tự.</span>
        </div>
        <div style="display:flex;justify-content:flex-end;gap:8px">
          <button type="button" class="btn btn-outline" data-action="close-modal">Huỷ</button>
          <button type="submit" class="btn btn-danger">Xác nhận khoá</button>
        </div>
      </form>
    `);
  }

  function openExpireEventModal(slug) {
    const ev = EVENTS.find(x => x.slug === slug);
    if (!ev) return;
    openDecisionModal({
      title: `Kết thúc sớm ${ev.code}?`,
      intro: `Sự kiện chuyển sang "Đã kết thúc" ngay hôm nay (${isoToVn(MOCK_TODAY)}).`,
      effects: ['Ngừng nhận hoạt động mới.', 'Không thể hoàn tác; muốn chạy tiếp hãy nhân bản sự kiện.', 'Thông báo tới VĐV đã tham gia.'],
      presets: ['Sự cố kỹ thuật, không thể tiếp tục.', 'Quyết định của BTC theo kế hoạch điều chỉnh.'],
      confirmLabel: 'Kết thúc sự kiện',
      danger: true,
      onConfirm: reason => {
        const { start } = parseEventRange(ev);
        ev.fullRange = `${isoToVn(start)} - 00:00 đến ${isoToVn(MOCK_TODAY)} - 23:59`;
        ev.dateLabel = `${isoToVn(start)} - ${isoToVn(MOCK_TODAY)}`;
        ev.status = 'ended';
        ev.statusText = STATUS_META.ended.text;
        ev.expiredEarly = true;
        logDecision('end_event_early', ev.code, reason, { eventSlug: ev.slug });
        showToast('Đã kết thúc sớm sự kiện', `${ev.code} ngừng nhận hoạt động mới; lý do đã lưu vào nhật ký.`);
      }
    });
  }

  function serializeEventForm(form) {
    const pub = form.elements.publish;
    return {
      slug: form.getAttribute('data-slug') || '',
      name: form.elements.name.value, code: form.elements.code.value, category: form.elements.category.value,
      start: form.elements.start.value, end: form.elements.end.value,
      organizer: form.elements.organizer.value, description: form.elements.description.value,
      featured: form.elements.featured.checked,
      sports: Array.from(form.querySelectorAll('input[name="sport"]:checked')).map(i => i.value),
      publish: pub && pub.type === 'checkbox' ? pub.checked : null
    };
  }

  function saveEventForm(form) {
    const fail = (msg, tab) => {
      STATE.manageDraft = serializeEventForm(form);
      STATE.manageFormTab = tab || 'info';
      renderAll();
      const el = document.getElementById('ef-error');
      el.textContent = msg;
      el.classList.remove('hidden');
    };
    const slug = form.getAttribute('data-slug');
    const ev = slug ? EVENTS.find(x => x.slug === slug) : null;

    const name = form.elements.name.value.trim();
    const code = form.elements.code.value.trim().toUpperCase();
    const start = form.elements.start.value;
    const end = form.elements.end.value;
    const sports = Array.from(form.querySelectorAll('input[name="sport"]:checked')).map(i => i.value);

    if (name.length < 5) return fail('Tên sự kiện cần ít nhất 5 ký tự.');
    if (!/^[A-Z0-9-]{3,12}$/.test(code)) return fail('Mã sự kiện gồm 3-12 ký tự chữ hoa, số hoặc dấu gạch ngang.');
    if (!ev && EVENTS.some(x => x.code === code)) return fail(`Mã ${code} đã tồn tại.`);
    if (!start || !end) return fail('Vui lòng chọn ngày bắt đầu và kết thúc.');
    if (end < start) return fail('Ngày kết thúc phải sau hoặc bằng ngày bắt đầu.');
    if (sports.length === 0) return fail('Chọn ít nhất một bộ môn hợp lệ.');
    const bdv = STATE.boardsDraft;
    if (bdv) {
      if (bdv.boards.length === 0) return fail('Cần ít nhất một bảng thi đấu.', 'boards');
      const bad = bdv.boards.findIndex(b => String(b.name || '').trim().length < 3);
      if (bad >= 0) return fail(`Bảng ${bad + 1}: tên cần ít nhất 3 ký tự.`, 'boards');
      const names = bdv.boards.map(b => b.name.trim().toLowerCase());
      if (new Set(names).size !== names.length) return fail('Tên các bảng thi đấu không được trùng nhau.', 'boards');
      const badGoal = bdv.boards.findIndex(b => (b.goalKm !== '' && Number(b.goalKm) < 0) || (b.goalDays !== '' && Number(b.goalDays) < 0));
      if (badGoal >= 0) return fail(`Bảng ${badGoal + 1}: mục tiêu km/số ngày không được âm.`, 'boards');
      const hasTeam = bdv.boards.some(isTeamBoard);
      if (hasTeam) {
        const named = bdv.teams.filter(t => String(t.name || '').trim());
        if (named.length < 2) return fail('Bảng đồng đội cần ít nhất 2 đội có tên.', 'boards');
        if (named.length !== bdv.teams.length) return fail('Có đội chưa nhập tên.', 'boards');
        if (new Set(named.map(t => t.name.trim().toLowerCase())).size !== named.length) return fail('Tên các đội không được trùng nhau.', 'boards');
        const noGoal = bdv.boards.findIndex(b => isTeamBoard(b) && (b.goalKm === '' || b.goalKm == null));
        if (noGoal >= 0) return fail(`Bảng ${noGoal + 1} (đồng đội): cần nhập mục tiêu km của đội.`, 'boards');
      }
    }

    const keepStatus = form.elements.publish.value === 'keep';
    const publish = keepStatus ? (ev.published !== false) : form.elements.publish.checked;
    const fields = {
      name, code,
      category: form.elements.category.value,
      organizer: form.elements.organizer.value.trim() || 'BTC CLB',
      description: form.elements.description.value.trim(),
      sports,
      featured: form.elements.featured.checked,
      published: publish,
      fullRange: `${isoToVn(start)} - 00:00 đến ${isoToVn(end)} - 23:59`,
      dateLabel: `${isoToVn(start)} - ${isoToVn(end)}`
    };

    if (ev) {
      const before = ev.fullRange;
      Object.assign(ev, fields);
      if (keepStatus) { /* khoá / đã kết thúc: giữ nguyên trạng thái */ }
      else if (!publish) { ev.status = 'draft'; ev.statusText = STATUS_META.draft.text; }
      else if (ev.status === 'draft' || before !== ev.fullRange) applyAutoStatus(ev);
    } else {
      const created = Object.assign({
        slug: uniqueSlug(slugify(name)),
        participants: 0, totalKm: 0, activitiesCount: 0,
        artwork: 'watermark'
      }, fields);
      if (publish) applyAutoStatus(created);
      else { created.status = 'draft'; created.statusText = STATUS_META.draft.text; }
      EVENTS.unshift(created);
    }

    const target = ev || EVENTS[0];
    target.rules = cloneRules(STATE.rulesConfig);
    // Bảng thi đấu & đội (đã kiểm tra hợp lệ ở trên) lưu cùng sự kiện
    const bd = STATE.boardsDraft;
    if (bd) {
      const label = sportsLabel(target.sports);
      target.boards = bd.boards.map(b => Object.assign({}, b, { sport: label, participants: b.participants || 0 }));
      if (target.slug === OPS_SLUG) TEAMS.splice(0, TEAMS.length, ...bd.teams.map(t => ({ id: t.id, name: t.name.trim(), captain: (t.captain || '').trim() })));
      else target.teams = bd.teams.map(t => ({ id: t.id, name: t.name.trim(), captain: (t.captain || '').trim() }));
    }
    STATE.page = 'manage';
    window.scrollTo({ top: 0, behavior: 'smooth' });
    renderAll();
    showToast(ev ? 'Đã lưu thay đổi sự kiện' : 'Đã tạo sự kiện mới', `${code} · ${publish ? 'Công khai' : 'Bản nháp'} · đã lưu rules_json & audit_logs.`);
  }

  /* ── 8c. Nhật ký hoạt động (mọi thành viên) & Chi tiết hoạt động kiểu Strava ─ */
  function seededRand(seed) {
    let t = seed >>> 0;
    return () => {
      t += 0x6D2B79F5;
      let r = Math.imul(t ^ (t >>> 15), 1 | t);
      r ^= r + Math.imul(r ^ (r >>> 7), 61 | r);
      return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
    };
  }

  const paceToSec = s => { const m = /(\d+):(\d+)/.exec(String(s)); return m ? Number(m[1]) * 60 + Number(m[2]) : 330; };
  const secToPace = sec => `${Math.floor(sec / 60)}:${String(Math.round(sec % 60)).padStart(2, '0')}`;
  const secToDur = sec => {
    const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = Math.round(sec % 60);
    return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`;
  };
  const dateLabelToTs = lbl => {
    const m = /(\d+)\/(\d+)(?:\/(\d+))?.*?(\d+):(\d+)/.exec(lbl);
    return m ? Date.UTC(m[3] ? Number(m[3]) : 2026, Number(m[2]) - 1, Number(m[1]), Number(m[4]), Number(m[5])) : 0;
  };

  const REASON_INFO = {
    SUNDAY_X2: 'Chủ nhật: km điểm nhân đôi (×2).',
    SPLIT_TOO_FAST: 'Có km chạy nhanh bất thường so với pace trung bình; chuyển sang chờ duyệt.',
    HR_NOT_FOLLOWING_SPEED: 'Nhịp tim gần như phẳng, không tăng theo tốc độ.',
    FILE_UPLOAD: 'Hoạt động từ tệp .gpx/.fit tải lên thủ công, không đồng bộ trực tiếp từ thiết bị.',
    SPEED_TOO_UNIFORM: 'Tốc độ đều bất thường (độ lệch rất nhỏ giữa các km).',
    GPS_JUMPS: 'Có điểm GPS nhảy bất thường (thường do nhà cao tầng).',
    DUPLICATE: 'Trùng thời gian với hoạt động khác của cùng VĐV; chỉ tính 1 hoạt động.',
    PACE_TOO_SLOW: 'Pace chậm hơn ngưỡng cho phép của giải.',
    FALSE_SPORT: 'Môn thể thao bị đổi từ nhóm đạp xe/xe máy sang chạy bộ.',
    GEAR_IS_BIKE: 'Hoạt động được gắn xe đạp trên Strava.'
  };

  const ACTIVITY_LOG = (function buildActivityLog() {
    const out = [];
    const flagInfo = id => REVIEW_QUEUE.find(r => r.activityId === id);

    MY_ACTIVITIES.forEach(a => {
      out.push({
        id: a.id, athleteId: 6, dateLabel: a.date, sport: a.sport, distanceKm: a.distanceKm,
        countedKm: a.countedKm, multiplier: a.multiplier, pointsKm: a.pointsKm, pace: a.pace,
        device: a.device, status: a.status, reasons: a.reasons || [], reasonText: a.reasonText, isSunday: a.isSunday
      });
    });

    const dates = [['29/11/2026 · 06:10', true, 0], ['28/11/2026 · 17:45', false, 0], ['26/11/2026 · 05:40', false, 0]];
    ATHLETES.forEach(ath => {
      if (ath.id === 6) return;
      const rnd = seededRand(ath.id * 7919);
      dates.forEach(([lbl, sun], i) => {
        const dist = Math.max(3.2, +(ath.dailyKm * (0.75 + rnd() * 0.5) + (i === 2 ? 2 : 0)).toFixed(1));
        const paceSec = 270 + Math.round(rnd() * 100);
        const id = 1360000000 + ath.id * 1000 + i * 37 + Math.round(rnd() * 30);
        const dev = ['Garmin Forerunner 255', 'COROS Pace 3', 'Apple Watch Series 9', 'Garmin Forerunner 265'][Math.floor(rnd() * 4)];
        out.push({
          id, athleteId: ath.id, dateLabel: lbl, sport: 'Run', distanceKm: dist, countedKm: dist,
          multiplier: sun ? 2 : 1, pointsKm: +(dist * (sun ? 2 : 1)).toFixed(1), pace: `${secToPace(paceSec)} /km`,
          device: dev, status: 'valid', reasons: sun ? ['SUNDAY_X2'] : [], reasonText: sun ? REASON_INFO.SUNDAY_X2 : 'Đủ GPS, nhịp tim & pace chuẩn',
          isSunday: sun, visibility: ath.id === 9 && i === 1 ? 'private' : 'everyone'
        });
      });
    });

    // Hoạt động có cờ trong hàng chờ duyệt: ghi đè bản sinh tự động của VĐV tương ứng
    REVIEW_QUEUE.forEach(r => {
      if (out.some(x => x.id === r.activityId)) {
        const ex = out.find(x => x.id === r.activityId);
        ex.flags = r.flags; ex.streamMetrics = r.streamMetrics; ex.riskScore = r.riskScore;
        return;
      }
      const dist = r.distanceKm;
      const sun = false;
      out.push({
        id: r.activityId, athleteId: r.athleteId, dateLabel: `${r.date.replace(' · ', '/2026 · ')}`, sport: 'Run', distanceKm: dist,
        countedKm: 0, multiplier: 1, pointsKm: 0, pace: r.pace, device: r.device, status: 'review',
        reasons: r.flags.map(f => f.split(' ')[0]), reasonText: 'Đang chờ BTC duyệt, chưa tính vào BXH.', isSunday: sun,
        flags: r.flags, streamMetrics: r.streamMetrics, riskScore: r.riskScore
      });
    });

    // Hoạt động bị loại của VĐV đã bị chặn (đổi môn từ Ride sang Run)
    out.push({
      id: 13609921, athleteId: 12, dateLabel: '28/11/2026 · 07:12', sport: 'Run', distanceKm: 21.4, countedKm: 0, multiplier: 1,
      pointsKm: 0, pace: '2:48 /km', device: 'Garmin Edge 540 (gắn xe b9921)', status: 'rejected', reasons: ['FALSE_SPORT', 'GEAR_IS_BIKE'],
      reasonText: 'Đã loại: môn bị đổi từ Ride sang Run.', isSunday: false, riskScore: 90,
      flags: ['FALSE_SPORT', 'GEAR_IS_BIKE'], streamMetrics: 'peak_60s: 34.2 km/h · cadence_zero: 61% · gear: b9921'
    });

    out.forEach(a => { a.ts = dateLabelToTs(a.dateLabel); });
    return out.sort((x, y) => y.ts - x.ts);
  })();

  // Thành viên khác chỉ thấy ngày, không thấy giờ chạy (tránh lộ thói quen sinh hoạt)
  const dateOnly = lbl => String(lbl).split('·')[0].trim();
  const getAthlete = id => ATHLETES.find(a => a.id === id);
  const getActivity = id => ACTIVITY_LOG.find(a => a.id === Number(id));
  const viewerId = () => (STATE.role === 'athlete' ? 6 : STATE.role === 'blocked' ? 12 : null);

  // admin: thấy hết · owner: chủ hoạt động · member: thành viên khác (chỉ số tóm tắt) · none: chưa đăng nhập
  function activityTier(act) {
    if (STATE.role === 'admin') return 'admin';
    if (STATE.role === 'guest') return 'none';
    return viewerId() === act.athleteId ? 'owner' : 'member';
  }

  function actStatusBadge(a) {
    if (a.status === 'valid') return `<span class="badge badge-ok">${ICONS.check} Hợp lệ</span>`;
    if (a.status === 'review') return `<span class="badge badge-warn">${ICONS.shield} Cần duyệt</span>`;
    if (a.status === 'duplicate') return '<span class="badge badge-neutral">Trùng lặp</span>';
    return `<span class="badge badge-danger">${ICONS.ban} Bị loại</span>`;
  }

  function actTitle(a) {
    const h = Number((/·\s*(\d+):/.exec(a.dateLabel) || [0, 8])[1]);
    const part = h < 11 ? 'sáng' : h < 14 ? 'trưa' : h < 18 ? 'chiều' : 'tối';
    return `${a.sport === 'TrailRun' ? 'Chạy địa hình' : 'Chạy bộ'} buổi ${part}`;
  }

  // Sinh số liệu chi tiết (splits, HR, độ cao, tuyến) từ id hoạt động: ổn định giữa các lần render
  const _detailCache = {};
  function buildActivityDetail(a) {
    if (_detailCache[a.id]) return _detailCache[a.id];
    const rnd = seededRand(a.id);
    const base = paceToSec(a.pace);
    const kmFull = Math.floor(a.distanceKm);
    const rest = +(a.distanceKm - kmFull).toFixed(2);
    const uniform = (a.flags || []).some(f => f.startsWith('SPEED_TOO_UNIFORM'));
    const fastKm = (a.flags || []).some(f => f.startsWith('SPLIT_TOO_FAST')) ? 4 : 0;
    const flatHr = (a.flags || []).some(f => f.startsWith('HR_NOT_FOLLOWING_SPEED'));
    const hasHr = !/Upload GPX|\.GPX/i.test(a.device) || flatHr;
    const baseHr = 138 + Math.round(rnd() * 14);
    const splits = [];
    let elev = 0;
    const count = kmFull + (rest >= 0.1 ? 1 : 0);
    for (let i = 0; i < count; i++) {
      const dist = i < kmFull ? 1 : rest;
      let pace = uniform ? base + Math.round((rnd() - 0.5) * 3) : base + Math.round((rnd() - 0.5) * 26) + (i === 0 ? 14 : 0);
      if (fastKm && i === fastKm - 1) pace = 166;
      const dElev = Math.round((rnd() - 0.45) * 16);
      elev += Math.max(0, dElev);
      const hr = hasHr ? (flatHr ? 126 + Math.round((rnd() - 0.5) * 4) : Math.min(188, baseHr + Math.round(i * 1.4 + (base - pace) * 0.3 + (rnd() - 0.5) * 6))) : null;
      splits.push({ km: i + 1, dist, paceSec: pace, elevDelta: dElev, hr, fast: i === fastKm - 1 && fastKm > 0 });
    }
    const movingSec = Math.round(splits.reduce((s, x) => s + x.paceSec * x.dist, 0));
    const stopPct = uniform ? 0.002 : 0.01 + rnd() * 0.04;
    const elapsedSec = Math.round(movingSec * (1 + stopPct));
    const hrs = splits.map(s => s.hr).filter(Boolean);
    const avgHr = hrs.length ? Math.round(hrs.reduce((x, y) => x + y, 0) / hrs.length) : null;
    const hasCad = hasHr && !/Strava iPhone/i.test(a.device);

    // tuyến minh hoạ: vòng khép kín có nhiễu
    const pts = [];
    const N = 46, cx = 200, cy = 125;
    const rx = 120 + rnd() * 40, ry = 60 + rnd() * 30, ph = rnd() * Math.PI * 2;
    for (let i = 0; i <= N; i++) {
      const t = (i / N) * Math.PI * 2;
      pts.push([
        cx + Math.cos(t + ph) * rx * (1 + 0.12 * Math.sin(3 * t + ph)) + (rnd() - 0.5) * 5,
        cy + Math.sin(t + ph) * ry * (1 + 0.15 * Math.cos(2 * t)) + (rnd() - 0.5) * 5
      ]);
    }
    const d = {
      splits, movingSec, elapsedSec,
      avgPaceSec: Math.round(movingSec / a.distanceKm),
      elevGain: elev, avgHr, maxHr: hrs.length ? Math.max(...hrs) + 9 : null,
      avgCad: hasCad ? 164 + Math.round(rnd() * 8) : null,
      route: pts,
      stopPct: +(stopPct * 100).toFixed(1),
      gear: /b9921/.test(a.device) ? 'b9921 (Xe đạp)' : 'g' + (1000000 + Math.round(rnd() * 8999999)) + ' (Giày chạy)',
      polylineHash: 'ph_' + Math.round(rnd() * 1e9).toString(16),
      streamHash: 'sh_' + Math.round(rnd() * 1e9).toString(16)
    };
    _detailCache[a.id] = d;
    return d;
  }

  function svgLineChart(values, opts) {
    const o = Object.assign({ color: '#fc4c02', fill: true, invert: false, w: 640, h: 110, unit: '' }, opts);
    const vs = values.filter(v => v != null);
    if (vs.length < 2) return '<div class="text-xs text-muted">Không có dữ liệu</div>';
    let lo = Math.min(...vs), hi = Math.max(...vs);
    if (hi === lo) { hi += 1; lo -= 1; }
    const padY = 10;
    const x = i => (i / (values.length - 1)) * (o.w - 2);
    const y = v => {
      const t = (v - lo) / (hi - lo);
      return padY + (o.invert ? t : 1 - t) * (o.h - padY * 2);
    };
    const line = values.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v == null ? lo : v).toFixed(1)}`).join('');
    const area = `${line}L${x(values.length - 1).toFixed(1)},${o.h}L0,${o.h}Z`;
    const dots = values.map((v, i) => v == null ? '' : `<circle cx="${x(i).toFixed(1)}" cy="${y(v).toFixed(1)}" r="9" fill="transparent"><title>Km ${i + 1}: ${o.fmt ? o.fmt(v) : v}${o.unit}</title></circle>`).join('');
    return `
      <svg viewBox="0 0 ${o.w} ${o.h}" class="act-chart-svg" preserveAspectRatio="none" role="img" aria-label="${o.label || 'Biểu đồ'}">
        ${o.fill ? `<path d="${area}" fill="${o.color}" opacity="0.14"/>` : ''}
        <path d="${line}" fill="none" stroke="${o.color}" stroke-width="2" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>
        ${dots}
      </svg>
      <div class="act-chart-range"><span>${o.fmt ? o.fmt(o.invert ? lo : hi) : hi}${o.unit}</span><span>${o.fmt ? o.fmt(o.invert ? hi : lo) : lo}${o.unit}</span></div>`;
  }

  function renderRouteMap(d) {
    const path = d.route.map((p, i) => `${i ? 'L' : 'M'}${p[0].toFixed(1)},${p[1].toFixed(1)}`).join('');
    const s = d.route[0], e = d.route[d.route.length - 1];
    return `
      <svg viewBox="0 0 400 250" class="act-map-svg" role="img" aria-label="Bản đồ tuyến chạy minh hoạ">
        <rect width="400" height="250" fill="#eef2ee"/>
        <g stroke="#dfe6df" stroke-width="10" fill="none" stroke-linecap="round">
          <path d="M-10 60 L420 40"/><path d="M-10 190 L420 210"/><path d="M90 -10 L110 260"/><path d="M300 -10 L280 260"/>
        </g>
        <g stroke="#ffffff" stroke-width="5" fill="none" stroke-linecap="round">
          <path d="M-10 60 L420 40"/><path d="M-10 190 L420 210"/><path d="M90 -10 L110 260"/><path d="M300 -10 L280 260"/>
        </g>
        <path d="M0 230 Q80 200 150 232 T400 224 L400 250 L0 250Z" fill="#cfe5f5" opacity="0.8"/>
        <path d="${path}" fill="none" stroke="#fff" stroke-width="7" stroke-linejoin="round" stroke-linecap="round"/>
        <path d="${path}" fill="none" stroke="#fc4c02" stroke-width="4" stroke-linejoin="round" stroke-linecap="round"/>
        <circle cx="${s[0].toFixed(1)}" cy="${s[1].toFixed(1)}" r="7" fill="#16a34a" stroke="#fff" stroke-width="2.5"/>
        <circle cx="${e[0].toFixed(1)}" cy="${e[1].toFixed(1)}" r="7" fill="#0f172a" stroke="#fff" stroke-width="2.5"/>
      </svg>`;
  }

  function lockedCard(title, text) {
    return `
      <section class="act-card act-locked">
        <div class="act-locked-icon">${ICONS.lock}</div>
        <div>
          <div class="font-bold" style="font-size:0.95rem">${title}</div>
          <p class="text-xs text-muted" style="margin-top:3px;line-height:1.5">${text}</p>
        </div>
      </section>`;
  }

  function renderActivityDetailPage() {
    const a = getActivity(STATE.activityId);
    if (!a) {
      return `<div class="container" style="padding-top:24px"><button class="manage-back" data-action="activity-back">${ICONS.chevronLeft}<span>Quay lại</span></button><p class="text-muted">Không tìm thấy hoạt động.</p></div>`;
    }
    const ath = getAthlete(a.athleteId);
    const tier = activityTier(a);
    const back = `<button type="button" class="manage-back" data-action="activity-back">${ICONS.chevronLeft}<span>${STATE.activityReturn && STATE.activityReturn.label ? STATE.activityReturn.label : 'Quay lại'}</span></button>`;

    if (tier === 'none') {
      return `<div class="container" style="padding-top:20px">${back}<div class="auth-gate-box" style="margin-top:12px"><h3 style="font-size:1.05rem;font-weight:700">Đăng nhập để xem hoạt động</h3><p class="text-sm text-muted mt-2 mb-4">Chi tiết hoạt động chỉ dành cho thành viên đã kết nối Strava và đồng ý chia sẻ số liệu trong CLB.</p><button class="btn btn-strava" data-action="open-strava-login">${ICONS.strava}<span>Connect with Strava</span></button></div></div>`;
    }

    const isPrivate = a.visibility === 'private';
    if (isPrivate && tier === 'member') {
      return `<div class="container" style="padding-top:20px">${back}<div class="act-card" style="margin-top:12px"><h1 class="manage-title" style="font-size:1.25rem">Hoạt động riêng tư</h1><p class="text-sm text-muted mt-2">VĐV đặt hoạt động này ở chế độ "Chỉ mình tôi" trên Strava. Hoạt động vẫn được tính điểm nhưng tên, bản đồ và số liệu không hiển thị cho người khác (BR-16).</p></div></div>`;
    }

    const d = buildActivityDetail(a);
    const full = STATE.rulesConfig.activityLogVisibility === 'full';
    const seeMapHr = tier === 'admin' || tier === 'owner';
    const seeSplits = seeMapHr || full;
    const fastest = Math.min(...d.splits.map(s => s.paceSec));
    const slowest = Math.max(...d.splits.map(s => s.paceSec));
    const flagged = (a.flags && a.flags.length) || (a.reasons || []).some(r => r !== 'SUNDAY_X2');

    const stat = (label, value, unit, dim) => `
      <div class="act-stat ${dim ? 'is-dim' : ''}">
        <div class="act-stat-value">${value}${unit ? `<small>${unit}</small>` : ''}</div>
        <div class="act-stat-label">${label}</div>
      </div>`;
    const lockedVal = '<span class="act-stat-lock" title="Chỉ chủ hoạt động và BTC xem được">—</span>';

    const stats = [
      stat('Cự ly', fmtKm(a.distanceKm), ' km'),
      stat('Thời gian di chuyển', secToDur(d.movingSec), ''),
      stat('Pace trung bình', secToPace(d.avgPaceSec), ' /km'),
      stat('Độ cao tăng', seeMapHr ? d.elevGain : lockedVal, seeMapHr ? ' m' : '', !seeMapHr),
      stat('Nhịp tim TB', seeMapHr ? (d.avgHr || '—') : lockedVal, seeMapHr && d.avgHr ? ' bpm' : '', !seeMapHr),
      stat('Cadence TB', seeMapHr ? (d.avgCad || '—') : lockedVal, seeMapHr && d.avgCad ? ' spm' : '', !seeMapHr)
    ].join('');

    const reasonList = (a.reasons || []).map(code => `
      <li><span class="act-reason-code">${code}</span><span>${REASON_INFO[code] || ''}</span></li>`).join('');

    const verdict = `
      <section class="act-card">
        <div class="act-card-head"><h2>Kết quả chấm điểm</h2>${actStatusBadge(a)}</div>
        <dl class="act-dl">
          <div><dt>Cự ly tính điểm</dt><dd class="num">${a.countedKm > 0 ? fmtKm(a.countedKm) : '0.0'} km</dd></div>
          <div><dt>Hệ số ngày</dt><dd class="num">×${a.multiplier}${a.isSunday ? ' (Chủ nhật)' : ''}</dd></div>
          <div><dt>Km điểm</dt><dd class="num" style="color:${a.pointsKm > 0 ? 'var(--ok-text)' : 'var(--ink-muted)'}">${a.pointsKm > 0 ? '+' + fmtKm(a.pointsKm) : '0.0'} km</dd></div>
        </dl>
        ${tier === 'member'
          ? `<p class="text-xs text-muted" style="margin-top:10px">${a.status === 'valid' ? 'Hoạt động hợp lệ và đã được tính vào bảng xếp hạng.' : a.status === 'rejected' ? 'Hoạt động không được tính vào bảng xếp hạng.' : 'Hoạt động đang chờ BTC kiểm tra.'}</p>`
          : `<ul class="act-reasons">${reasonList || '<li><span class="text-xs text-muted">Không có cờ. Đủ GPS, nhịp tim và pace trong ngưỡng.</span></li>'}</ul>
             <p class="text-xs text-muted" style="margin-top:8px">${esc(a.reasonText || '')}</p>
             ${a.overrideReason ? `<p class="act-override-note"><strong>Lý do của BTC:</strong> ${esc(a.overrideReason)}</p>` : ''}`}
      </section>`;

    const eventRules = STATE.rulesConfig;
    const adminPanel = tier !== 'admin' ? '' : `
      <section class="act-card">
        <div class="act-card-head"><h2>Phân tích chống gian lận</h2><span class="badge ${a.riskScore >= 50 ? 'badge-danger' : a.riskScore ? 'badge-warn' : 'badge-ok'} num">${a.riskScore || 0} / 100</span></div>
        ${a.flags ? `<div style="display:flex;gap:5px;flex-wrap:wrap;margin-bottom:8px">${a.flags.map(f => `<span class="badge badge-warn">${esc(f)}</span>`).join('')}</div>` : ''}
        <dl class="act-dl act-dl-mono">
          <div><dt>Chỉ số stream</dt><dd>${esc(a.streamMetrics || 'peak_60s: ' + (3600 / (d.avgPaceSec * 0.93)).toFixed(1) + ' km/h · hr_corr: 0.78')}</dd></div>
          <div><dt>Thời gian dừng</dt><dd>${d.stopPct}%</dd></div>
          <div><dt>Tổng thời gian (elapsed)</dt><dd>${secToDur(d.elapsedSec)}</dd></div>
          <div><dt>Gear</dt><dd>${esc(d.gear)}</dd></div>
          <div><dt>polyline_hash</dt><dd>${d.polylineHash}</dd></div>
          <div><dt>stream_hash</dt><dd>${d.streamHash}</dd></div>
        </dl>
        <div class="act-admin-actions">
          ${a.status !== 'valid' ? `<button class="btn btn-outline" style="color:var(--ok-text);border-color:var(--ok-border)" data-act-override="${a.id}" data-act-val="valid">Duyệt hợp lệ</button>` : ''}
          ${a.status !== 'rejected' ? `<button class="btn btn-outline" style="color:var(--danger-text);border-color:var(--danger-border)" data-act-override="${a.id}" data-act-val="rejected">Loại bỏ</button>` : ''}
          ${ath && !ath.blocked ? `<button class="btn btn-danger" data-open-block-user="${ath.id}">Chặn VĐV</button>` : ''}
        </div>
      </section>`;

    const timeline = tier === 'member' ? '' : `
      <section class="act-card">
        <div class="act-card-head"><h2>Dòng xử lý</h2></div>
        <ol class="act-timeline">
          <li><b>Webhook nhận</b><span>activity.create · ${esc(a.dateLabel)} +1 phút</span></li>
          <li><b>Lấy chi tiết & streams</b><span>GET /activities/${a.id}</span></li>
          <li><b>Rule Engine</b><span>${a.status === 'valid' ? 'Hợp lệ' : a.status === 'review' ? 'Chuyển hàng chờ duyệt' : a.status === 'duplicate' ? 'Loại do trùng lặp' : 'Loại'}${a.riskScore ? ' · rủi ro ' + a.riskScore : ''}</span></li>
          ${AUDIT_LOG.filter(r => r.targetId === a.id).map(r => `<li><b>${esc(ACTION_LABELS[r.action] || r.action)}${r.result ? ' → ' + (r.result === 'valid' ? 'Hợp lệ' : 'Từ chối') : ''}</b><span>${esc(r.actor)} · ${esc(r.ts)}<br/>Lý do: ${esc(r.reason)}</span></li>`).join('')}
          <li><b>BXH</b><span>${a.pointsKm > 0 ? 'Cập nhật +' + fmtKm(a.pointsKm) + ' km điểm' : 'Không thay đổi'} · phát WebSocket</span></li>
        </ol>
      </section>`;

    const mapCard = seeMapHr
      ? `<section class="act-card act-map-card">${renderRouteMap(d)}<div class="act-map-note">Bản đồ lấy trực tiếp từ Strava khi xem, không lưu vào hệ thống.</div></section>`
      : lockedCard('Bản đồ & nhịp tim đang ẩn', 'Theo điều khoản Strava, bản đồ, nhịp tim và cadence của một VĐV chỉ chủ hoạt động và BTC được xem. Các thành viên khác chỉ thấy chỉ số tổng hợp.');

    const chartsCard = !seeSplits ? '' : `
      <section class="act-card">
        <div class="act-card-head"><h2>Biểu đồ theo km</h2></div>
        <div class="act-chart"><div class="act-chart-title">Pace (/km)</div>${svgLineChart(d.splits.map(s => s.paceSec), { color: '#fc4c02', invert: true, fmt: secToPace, label: 'Pace theo km' })}</div>
        ${seeMapHr ? `<div class="act-chart"><div class="act-chart-title">Nhịp tim (bpm)</div>${d.avgHr ? svgLineChart(d.splits.map(s => s.hr), { color: '#dc2626', unit: '', label: 'Nhịp tim theo km' }) : '<div class="text-xs text-muted">Thiết bị không ghi nhịp tim.</div>'}</div>
        <div class="act-chart"><div class="act-chart-title">Độ cao (m)</div>${svgLineChart(d.splits.reduce((acc, s) => { acc.push((acc.length ? acc[acc.length - 1] : 0) + s.elevDelta); return acc; }, []), { color: '#0891b2', label: 'Độ cao theo km' })}</div>` : ''}
      </section>`;

    const splitsCard = !seeSplits ? '' : `
      <section class="act-card">
        <div class="act-card-head"><h2>Splits (mỗi km)</h2></div>
        <div class="data-table-wrap" style="border:0">
          <table class="data-table act-splits">
            <thead><tr><th>Km</th><th>Pace</th><th style="width:38%"></th>${seeMapHr ? '<th style="text-align:right">Độ cao</th><th style="text-align:right">Nhịp tim</th>' : ''}</tr></thead>
            <tbody>
              ${d.splits.map(s => {
                const w = 30 + ((slowest - s.paceSec) / Math.max(1, slowest - fastest)) * 70;
                const flaggedRow = seeMapHr && s.fast;
                return `<tr class="${flaggedRow ? 'row-flag' : ''}">
                  <td class="num font-bold">${s.dist < 1 ? s.dist.toFixed(2) : s.km}</td>
                  <td class="num">${secToPace(s.paceSec)}${flaggedRow ? ' <span class="badge badge-warn">Quá nhanh</span>' : ''}</td>
                  <td><div class="act-bar"><span style="width:${w.toFixed(0)}%;background:${flaggedRow ? '#d97706' : '#fc4c02'}"></span></div></td>
                  ${seeMapHr ? `<td class="num" style="text-align:right">${s.elevDelta > 0 ? '+' : ''}${s.elevDelta} m</td><td class="num" style="text-align:right">${s.hr || '—'}</td>` : ''}
                </tr>`;
              }).join('')}
            </tbody>
          </table>
        </div>
      </section>`;

    return `
      <div class="container act-page">
        ${back}
        <header class="act-header">
          <div class="act-header-main">
            ${ath ? renderAvatar(ath.initials, 'av-lg') : ''}
            <div style="min-width:0">
              <div class="act-athlete">${ath ? esc(ath.name) : 'VĐV'} <span class="text-muted" style="font-weight:500">· ${ath ? esc(getTeamName(ath.teamId)) : ''}</span></div>
              <h1 class="act-title">${a.sport === 'TrailRun' ? ICONS.trail : ICONS.run} ${actTitle(a)}</h1>
              <div class="act-meta">${esc(tier === 'member' ? dateOnly(a.dateLabel) : a.dateLabel)} · ${esc(a.device)} · <span class="mono">#${a.id}</span>${a.isSunday ? ' · <span class="badge badge-blue">CN ×2</span>' : ''}</div>
            </div>
          </div>
          <div class="act-header-side">
            ${actStatusBadge(a)}
            ${tier !== 'member' ? `<a class="strava-link-btn btn" href="https://www.strava.com/activities/${a.id}" target="_blank" rel="noopener noreferrer">Xem trên Strava ${ICONS.external}</a>` : ''}
          </div>
        </header>

        ${tier === 'member' ? `<div class="manage-notice" style="background:var(--bg-subtle);border-color:var(--border-light);color:var(--ink-secondary)">Bạn đang xem với tư cách thành viên CLB: chỉ hiển thị chỉ số tổng hợp của hoạt động này.</div>` : ''}
        ${a.status === 'rejected' && ath && ath.blocked && tier === 'member' ? '' : ''}

        <div class="act-stat-strip">${stats}</div>

        <div class="act-grid">
          <div class="act-col-main">
            ${mapCard}
            ${chartsCard}
            ${splitsCard}
          </div>
          <aside class="act-col-side">
            ${verdict}
            ${adminPanel}
            ${timeline}
            <section class="act-card act-attr">
              <span class="text-xs text-muted">Dữ liệu từ Strava · Chỉ dùng trong CLB</span>
              <span style="display:inline-flex;align-items:center;gap:5px;font-weight:700;color:var(--strava-orange);font-size:0.72rem">${ICONS.strava} POWERED BY STRAVA</span>
            </section>
          </aside>
        </div>
      </div>
    `;
  }

  function renderActivityLogPage() {
    return `<div class="container" style="padding-top:24px">${renderActivityLogTab(getSelectedEvent())}</div>`;
  }

  function renderActivityLogTab(ev) {
    const tier = STATE.role === 'admin' ? 'admin' : STATE.role === 'guest' ? 'none' : 'member';
    const vis = STATE.rulesConfig.activityLogVisibility;
    if (tier === 'none') {
      return `<div class="auth-gate-box"><h3 style="font-size:1.05rem;font-weight:700">Đăng nhập để xem nhật ký hoạt động</h3><p class="text-sm text-muted mt-2 mb-4">Nhật ký hoạt động chỉ dành cho thành viên đã kết nối Strava và đồng ý chia sẻ số liệu tổng hợp trong CLB.</p><button class="btn btn-strava" data-action="open-strava-login">${ICONS.strava}<span>Connect with Strava</span></button></div>`;
    }
    if (vis === 'off' && tier !== 'admin') {
      return `<div class="auth-gate-box"><h3 style="font-size:1.05rem;font-weight:700">BTC chưa mở nhật ký hoạt động</h3><p class="text-sm text-muted mt-2">Bạn vẫn xem được hoạt động của chính mình ở tab "Tiến độ & Hoạt động của tôi".</p></div>`;
    }

    const q = STATE.logSearch.trim().toLowerCase();
    const rows = ACTIVITY_LOG.filter(a => {
      const ath = getAthlete(a.athleteId);
      if (STATE.logStatus !== 'all' && a.status !== STATE.logStatus) return false;
      if (STATE.logTeam !== 'all' && (!ath || ath.teamId !== STATE.logTeam)) return false;
      if (q && !(ath && ath.name.toLowerCase().includes(q)) && !String(a.id).includes(q)) return false;
      return true;
    });
    const shown = rows.slice(0, 24);
    const isAdmin = tier === 'admin';

    return `
      <div class="act-log">
        <div class="flex-between flex-wrap mb-3" style="gap:8px">
          <div>
            <h1 class="manage-title">Nhật ký hoạt động</h1>
            <p class="text-sm text-muted" style="margin-top:2px">Sự kiện: <strong>${esc(ev.name)}</strong></p>
            <p class="text-xs text-muted mt-2">Mọi thành viên xem được. Thành viên khác chỉ thấy chỉ số tổng hợp (cự ly, thời gian, pace, trạng thái); bản đồ và nhịp tim chỉ chủ hoạt động và BTC xem được.</p>
          </div>
          <span class="badge badge-blue">${rows.length} hoạt động</span>
        </div>

        <div class="manage-toolbar" style="flex-wrap:wrap">
          <div class="input-search-wrap manage-search">
            ${ICONS.search}
            <input id="log-search-input" type="search" class="input-field" placeholder="Tìm theo tên VĐV hoặc mã hoạt động..." value="${esc(STATE.logSearch)}" />
          </div>
          <select id="log-status-select" class="select-field" style="max-width:190px" aria-label="Lọc trạng thái">
            <option value="all">Mọi trạng thái</option>
            <option value="valid" ${STATE.logStatus === 'valid' ? 'selected' : ''}>Hợp lệ</option>
            <option value="review" ${STATE.logStatus === 'review' ? 'selected' : ''}>Cần duyệt</option>
            <option value="rejected" ${STATE.logStatus === 'rejected' ? 'selected' : ''}>Bị loại</option>
            <option value="duplicate" ${STATE.logStatus === 'duplicate' ? 'selected' : ''}>Trùng lặp</option>
          </select>
          <select id="log-team-select" class="select-field" style="max-width:190px" aria-label="Lọc đội">
            <option value="all">Mọi đội</option>
            ${TEAMS.map(t => `<option value="${t.id}" ${STATE.logTeam === t.id ? 'selected' : ''}>${t.name}</option>`).join('')}
          </select>
        </div>

        <div class="data-table-wrap" style="margin-top:12px">
          <table class="data-table act-log-table">
            <thead>
              <tr>
                <th>VĐV</th><th>Hoạt động</th>
                <th style="text-align:right">Cự ly</th><th style="text-align:right">Pace</th>
                <th style="text-align:right">Km điểm</th><th>Trạng thái</th>${isAdmin ? '<th style="text-align:right">Rủi ro</th>' : ''}
              </tr>
            </thead>
            <tbody>
              ${shown.length === 0 ? `<tr><td colspan="${isAdmin ? 7 : 6}" style="text-align:center;padding:32px" class="text-sm text-muted">Không có hoạt động phù hợp.</td></tr>` : shown.map(a => {
                const ath = getAthlete(a.athleteId);
                const priv = a.visibility === 'private' && !(isAdmin || viewerId() === a.athleteId);
                return `
                  <tr class="act-log-row" data-open-activity="${a.id}" tabindex="0" role="button">
                    <td>
                      <div style="display:flex;align-items:center;gap:8px">
                        ${ath ? renderAvatar(ath.initials, 'av-sm') : ''}
                        <div><div class="font-bold">${ath ? esc(ath.name) : 'VĐV'}</div><div class="text-xs text-muted">${ath ? esc(getTeamName(ath.teamId)) : ''}</div></div>
                      </div>
                    </td>
                    <td>
                      <div class="font-bold">${priv ? 'Hoạt động riêng tư' : actTitle(a)}</div>
                      <div class="text-xs text-muted">${esc(isAdmin || viewerId() === a.athleteId ? a.dateLabel : dateOnly(a.dateLabel))}${a.isSunday ? ' · CN ×2' : ''}</div>
                    </td>
                    <td class="num" style="text-align:right">${fmtKm(a.distanceKm)} km</td>
                    <td class="num" style="text-align:right">${priv ? '—' : esc(a.pace)}</td>
                    <td class="num font-bold" style="text-align:right;color:${a.pointsKm > 0 ? 'var(--ok-text)' : 'var(--ink-faint)'}">${a.pointsKm > 0 ? '+' + fmtKm(a.pointsKm) : '0.0'}</td>
                    <td>${actStatusBadge(a)}</td>
                    ${isAdmin ? `<td class="num" style="text-align:right;color:${a.riskScore >= 50 ? 'var(--danger-text)' : a.riskScore ? 'var(--warn-text)' : 'var(--ink-faint)'}">${a.riskScore || '—'}</td>` : ''}
                  </tr>`;
              }).join('')}
            </tbody>
          </table>
        </div>
        ${rows.length > shown.length ? `<p class="text-xs text-muted" style="margin-top:8px">Đang hiển thị ${shown.length}/${rows.length} hoạt động mới nhất. Dùng bộ lọc để thu hẹp.</p>` : ''}
      </div>`;
  }

  /* ── 9. Modals (Block User 2-Step, Appeal, Override, Team Details, Strava) ─ */
  function openModal(html) {
    const root = document.getElementById('modal-root');
    root.innerHTML = `<div class="modal-backdrop" data-close-backdrop="true"><div class="modal-dialog" role="dialog" aria-modal="true">${html}</div></div>`;
  }

  function closeModal() {
    document.getElementById('modal-root').innerHTML = '';
  }

  function openBlockUserModal(userId) {
    const u = ATHLETES.find(x => x.id === Number(userId));
    if (!u) return;
    openModal(`
      <h3 style="font-size:1.15rem;font-weight:800;margin-bottom:6px">Chặn thủ công vận động viên</h3>
      <p class="text-xs text-muted mb-4">
        Bạn sắp chặn <strong>${u.name}</strong>. Km hiện tại (<strong class="num">${fmtKm(u.pointsKm)} km</strong>) sẽ bị loại khỏi BXH cá nhân và trừ khỏi tổng <strong>${getTeamName(u.teamId)}</strong>.
      </p>
      <form id="block-user-form" data-target-uid="${u.id}" class="form-stack">
        <div class="field-block">
          <label class="field-label" for="blk-scope">Phạm vi chặn</label>
          <select id="blk-scope" name="scope" class="select-field">
            <option value="event">Chỉ sự kiện này (${esc((EVENTS.find(e => e.slug === STATE.manageFormSlug) || getSelectedEvent()).name)})</option>
            <option value="global">Mọi sự kiện hiện tại & tương lai (Global)</option>
          </select>
        </div>
        <div class="field-block">
          <label class="field-label" for="blk-code">Mã lý do (reason_code — Bắt buộc)</label>
          <select id="blk-code" name="reasonCode" class="select-field">
            <option value="COPIED_DATA">COPIED_DATA — Sao chép tuyến đường / GPX</option>
            <option value="FALSE_SPORT">FALSE_SPORT — Đi xe / đạp xe ghi nhận thành chạy bộ</option>
            <option value="SHARED_ACCOUNT">SHARED_ACCOUNT — Đeo thiết bị hộ người khác</option>
            <option value="RULE_VIOLATION">RULE_VIOLATION — Vi phạm thể lệ chung</option>
          </select>
        </div>
        <div class="field-block">
          <label class="field-label" for="blk-public">Lý do công khai trên BXH (Ngắn gọn, không nêu chi tiết kỹ thuật)</label>
          <input id="blk-public" name="reasonPublic" class="input-field no-icon" value="Tài khoản bị loại khỏi xếp hạng do vi phạm thể lệ giải." />
        </div>
        <div class="field-block">
          <label class="field-label" for="blk-internal">Ghi chú bằng chứng nội bộ cho BTC (Bắt buộc)</label>
          <textarea id="blk-internal" name="reasonInternal" class="textarea-field" placeholder="Nhập mã hoạt động, chỉ số stream_hash / HR để lưu vào audit_logs..."></textarea>
          <span id="blk-error" class="field-error hidden">Vui lòng nhập ghi chú nội bộ tối thiểu 10 ký tự trước khi chặn.</span>
        </div>
        <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:6px">
          <button type="button" class="btn btn-outline" data-action="close-modal">Huỷ</button>
          <button type="submit" class="btn btn-danger">Xác nhận chặn & Phát WebSocket</button>
        </div>
      </form>
    `);
  }

  function openAppealModal() {
    openModal(`
      <h3 style="font-size:1.15rem;font-weight:800;margin-bottom:6px">Gửi kháng nghị tới Ban Tổ Chức</h3>
      <p class="text-xs text-muted mb-4">
        Mỗi quyết định chặn được gửi tối đa 1 kháng nghị đang mở. Kháng nghị sẽ do một Admin độc lập xem xét trong vòng 3 ngày làm việc.
      </p>
      <form id="appeal-form" class="form-stack">
        <div class="field-block">
          <label class="field-label" for="appeal-msg">Nội dung giải trình (Tối đa 1.000 ký tự)</label>
          <textarea id="appeal-msg" class="textarea-field" maxlength="1000" placeholder="Nêu rõ hoàn cảnh hoạt động, thiết bị ghi nhận và link Strava đối chứng..."></textarea>
          <span id="appeal-err" class="field-error hidden">Vui lòng nhập nội dung giải trình cụ thể (ít nhất 15 ký tự).</span>
        </div>
        <div style="display:flex;justify-content:flex-end;gap:8px">
          <button type="button" class="btn btn-outline" data-action="close-modal">Đóng</button>
          <button type="submit" class="btn btn-primary">Gửi kháng nghị</button>
        </div>
      </form>
    `);
  }

  function openTeamDetailModal(teamId) {
    const team = TEAMS.find(t => t.id === teamId);
    if (!team) return;
    const members = ATHLETES.filter(a => a.teamId === teamId).sort((a, b) => a.blocked - b.blocked || b.pointsKm - a.pointsKm);
    openModal(`
      <div class="flex-between mb-3">
        <div>
          <h3 style="font-size:1.15rem;font-weight:800">${team.name}</h3>
          <p class="text-xs text-muted">Đội trưởng: ${team.captain} · ${members.length} thành viên</p>
        </div>
        <button class="btn btn-outline" style="padding:5px 10px" data-action="close-modal">Đóng</button>
      </div>
      <div style="display:flex;flex-direction:column;gap:8px">
        ${members.map(m => `
          <div class="bxh-row ${m.blocked ? 'is-blocked' : ''}" style="grid-template-columns:1fr auto">
            <div class="athlete-cell">
              ${renderAvatar(m.initials, 'av-sm')}
              <div>
                <div class="athlete-name-line">
                  <span class="athlete-name">${m.name}</span>
                  ${m.blocked ? `<span class="badge badge-danger">${ICONS.ban} Không tính vào tổng đội</span>` : ''}
                </div>
                <div class="text-xs text-muted">${m.blocked ? 'Đã loại khỏi thống kê đội' : `${m.validDays} ngày hợp lệ`}</div>
              </div>
            </div>
            <div class="num font-bold">${m.blocked ? '—' : `${fmtKm(m.pointsKm)} km`}</div>
          </div>
        `).join('')}
      </div>
    `);
  }

  /* ── 9B. Join Event Screen (UC-02: Strava Scope + Profile + Team + Consent + Backfill) ─ */
  function renderJoinEventPage() {
    const openEvents = EVENTS.filter(e => e.published !== false && (e.status === 'running' || e.status === 'upcoming'));
    let ev = getSelectedEvent();
    if (ev.status !== 'running' && ev.status !== 'upcoming' && openEvents.length > 0) {
      ev = openEvents[0];
    }

    const jf = STATE.joinForm;
    const r = STATE.rulesConfig;
    const isJoined = STATE.joinedEventSlugs.includes(ev.slug);
    const isGuest = STATE.role === 'guest';
    const isBlocked = STATE.role === 'blocked';
    const targetGoalKm = jf.sex === 'F' ? r.finishMinKmFemale : r.finishMinKmMale;

    const teamCounts = TEAMS.map(t => {
      const members = ATHLETES.filter(a => a.teamId === t.id && !a.blocked);
      const km = members.reduce((s, a) => s + a.pointsKm, 0);
      return { ...t, count: members.length + 21, km };
    });

    const step1State = isGuest ? 'active' : 'done';
    const step2State = isGuest ? '' : isJoined ? 'done' : 'active';
    const step3State = isJoined ? 'done' : '';

    return `
      <div class="container" style="padding-top:24px">
        <!-- Top Back & Event Selector -->
        <div class="flex-between flex-wrap mb-4">
          <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">
            <button type="button" class="btn btn-outline" style="padding:6px 12px" data-action="back-from-join">
              ${ICONS.arrowLeft}
              <span>Quay lại sự kiện</span>
            </button>
            <span class="badge badge-blue">UC-02 · Đăng ký tham gia giải</span>
          </div>

          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
            <label for="join-event-select" class="text-xs text-muted font-bold">Chọn giải mở đăng ký:</label>
            <select id="join-event-select" class="select-field" style="height:36px">
              ${openEvents.map(x => `
                <option value="${x.slug}" ${x.slug === ev.slug ? 'selected' : ''}>
                  ${x.name} (${x.status === 'upcoming' ? 'Sắp mở' : 'Đang diễn ra'})
                </option>
              `).join('')}
            </select>
          </div>
        </div>

        <!-- 3-Step Registration Stepper -->
        <div class="stepper-bar" aria-label="Các bước tham gia sự kiện">
          <div class="step-pill-card ${step1State}">
            <span class="step-num-circle">${step1State === 'done' ? ICONS.check : '1'}</span>
            <div>
              <div class="text-xs text-muted">Bước 1 · OAuth 2.0</div>
              <div class="text-sm font-bold">Kết nối tài khoản Strava</div>
            </div>
          </div>
          <div class="step-pill-card ${step2State}">
            <span class="step-num-circle">${step2State === 'done' ? ICONS.check : '2'}</span>
            <div>
              <div class="text-xs text-muted">Bước 2 · Bảng & Đội (BR-01)</div>
              <div class="text-sm font-bold">Xác nhận hồ sơ & Chọn đội</div>
            </div>
          </div>
          <div class="step-pill-card ${step3State}">
            <span class="step-num-circle">${step3State === 'done' ? ICONS.check : '3'}</span>
            <div>
              <div class="text-xs text-muted">Bước 3 · Consent & Backfill</div>
              <div class="text-sm font-bold">Đồng ý thể lệ & Quét bài chạy</div>
            </div>
          </div>
        </div>

        <div class="detail-split">
          <!-- Left Column: State-Aware Registration Flow -->
          <div>
            ${isBlocked ? `
              <!-- HTTP 403 BLOCKED State (BR-19 & docs/10 §4) -->
              <div class="side-card" style="border-color:var(--danger-border);background:#fffafa">
                <div style="display:flex;align-items:center;gap:10px;margin-bottom:12px">
                  <span style="width:40px;height:40px;border-radius:12px;background:var(--danger-bg);color:var(--danger-text);display:grid;place-items:center">
                    ${ICONS.ban}
                  </span>
                  <div>
                    <span class="badge badge-danger">HTTP 403 BLOCKED</span>
                    <h2 style="font-size:1.18rem;font-weight:800;margin-top:3px">Tài khoản đang bị khoá quyền tham gia giải</h2>
                  </div>
                </div>
                <p class="text-sm" style="color:var(--ink-secondary);line-height:1.6;margin-bottom:16px">
                  Theo quy tắc <strong>BR-19</strong>, tài khoản đang trong danh sách chặn không thể đăng ký sự kiện mới hoặc chuyển đội thi đấu.
                  Lý do công khai: <strong>Vi phạm thể lệ giải</strong>.
                </p>
                <div style="display:flex;gap:10px;flex-wrap:wrap">
                  ${STATE.myAppealStatus === 'open'
                    ? `<span class="badge badge-warn" style="padding:8px 14px;font-size:0.8rem">Kháng nghị của bạn đang chờ BTC xử lý</span>`
                    : `<button type="button" class="btn btn-danger" data-action="open-appeal-modal">Gửi kháng nghị tới BTC</button>`
                  }
                  <button type="button" class="btn btn-outline" data-action="back-from-join">Xem thông tin giải</button>
                </div>
              </div>

            ` : isGuest ? `
              <!-- Step 1: Guest -> Connect Strava OAuth (docs/05 §2) -->
              <div class="side-card">
                <span class="badge badge-blue mb-2">Yêu cầu xác thực Strava</span>
                <h2 style="font-family:var(--font-display);font-size:1.35rem;font-weight:800;margin-bottom:8px">
                  Kết nối Strava để bắt đầu đăng ký "${ev.name}"
                </h2>
                <p class="text-sm text-muted mb-4" style="line-height:1.6">
                  Hệ thống sử dụng Strava làm nguồn dữ liệu duy nhất để tự động đồng bộ quãng đường qua Webhook, không cần nhập tay hay chụp màn hình đối soát.
                </p>

                <div class="toggles-stack mb-4">
                  <label class="toggle-row">
                    <div>
                      <div class="text-sm font-bold">Cấp quyền đọc bài riêng tư (scope: activity:read_all — Khuyến nghị)</div>
                      <div class="text-xs text-muted">Cho phép tính km cả bài để chế độ "Only me" (BR-16). Hệ thống không bao giờ hiển thị tên hay bản đồ bài chạy cho người khác.</div>
                    </div>
                    <input type="checkbox" id="join-scope-chk" class="toggle-switch" ${jf.scopeReadAll ? 'checked' : ''} />
                  </label>
                </div>

                <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:12px;padding-top:8px">
                  <span class="text-xs text-muted mono">OAuth Redirect: /auth/strava/callback</span>
                  <button type="button" class="btn btn-strava" data-action="join-connect-strava">
                    ${ICONS.strava}
                    <span>Connect with Strava</span>
                  </button>
                </div>
              </div>

            ` : jf.submitting ? `
              <!-- Submitting + Backfill Simulation Skeleton -->
              <div class="side-card">
                <div style="display:flex;align-items:center;gap:10px;margin-bottom:16px">
                  <span class="live-dot"></span>
                  <h2 style="font-size:1.15rem;font-weight:800">Đang khởi tạo hồ sơ thi đấu & chạy Backfill Strava...</h2>
                </div>
                <div style="display:flex;flex-direction:column;gap:10px">
                  <div class="skeleton" style="height:44px"></div>
                  <div class="skeleton" style="height:68px"></div>
                  <div class="skeleton" style="height:44px"></div>
                </div>
                <p class="text-xs text-muted mt-3 mono">
                  POST /api/events/${ev.slug}/join -&gt; ctx.waitUntil(backfillActivities) -&gt; evaluateUser()
                </p>
              </div>

            ` : isJoined ? `
              <!-- Already Joined Receipt & Manage Participation -->
              <div class="side-card">
                <div class="flex-between flex-wrap mb-4">
                  <div style="display:flex;align-items:center;gap:12px">
                    <span style="width:42px;height:42px;border-radius:12px;background:var(--ok-bg);color:var(--ok-text);border:1px solid var(--ok-border);display:grid;place-items:center">
                      ${ICONS.check}
                    </span>
                    <div>
                      <span class="badge badge-ok">Đã đăng ký thành công</span>
                      <h2 style="font-size:1.22rem;font-weight:800;margin-top:3px">Bạn đã là vận động viên chính thức của giải</h2>
                    </div>
                  </div>
                  <button type="button" class="btn btn-outline" style="font-size:0.78rem;padding:6px 11px" data-action="reset-join-demo">
                    Thử lại form đăng ký
                  </button>
                </div>

                <div class="overview-stats-grid" style="margin-bottom:20px">
                  <div class="tinted-stat-card">
                    <div class="text-xs text-muted">Hạng mục cá nhân</div>
                    <div class="font-bold mt-2" style="font-size:1.02rem">${jf.sex === 'F' ? 'Bảng Nữ (F)' : 'Bảng Nam (M)'}</div>
                    <div class="text-xs text-muted mt-2 num">Mục tiêu: ${targetGoalKm} km · ${r.finishMinDays} ngày</div>
                  </div>
                  <div class="tinted-stat-card">
                    <div class="text-xs text-muted">Đội thi đấu (BR-01)</div>
                    <div class="font-bold mt-2" style="font-size:1.02rem">${getTeamName(STATE.myTeamId)}</div>
                    <div class="text-xs text-muted mt-2">Đổi trước khoá đội 25/11</div>
                  </div>
                  <div class="tinted-stat-card">
                    <div class="text-xs text-muted">Trạng thái Backfill</div>
                    <div class="font-bold mt-2" style="font-size:1.02rem;color:var(--ok-text)">Đã đồng bộ tự động</div>
                    <div class="text-xs text-muted mt-2">Webhook realtime đang bật</div>
                  </div>
                </div>

                <div style="display:flex;flex-wrap:wrap;justify-content:space-between;gap:10px;padding-top:16px;border-top:1px solid var(--border-subtle)">
                  <div style="display:flex;gap:8px;flex-wrap:wrap">
                    <button type="button" class="btn btn-outline" data-action="open-team-change-modal">
                      Đổi đội thi đấu
                    </button>
                    ${ev.status === 'upcoming' ? `
                      <button type="button" class="btn btn-outline" style="color:var(--danger-text);border-color:var(--danger-border)" data-action="leave-upcoming-event">
                        Rời sự kiện (Trước giờ mở giải)
                      </button>
                    ` : `
                      <span class="text-xs text-muted" style="align-self:center">Giải đang diễn ra — Không thể tự rời giải (POST /leave khoá)</span>
                    `}
                  </div>
                  <button type="button" class="btn btn-primary" data-action="go-bxh-after-join">
                    <span>Vào xem Bảng xếp hạng</span>
                    ${ICONS.arrowRight}
                  </button>
                </div>
              </div>

            ` : `
              <!-- Active Registration Form (Steps 2 & 3) -->
              <form id="join-event-form" class="rules-panel">
                <!-- Block 1: Strava Linked Profile & Gender Category -->
                <div class="rule-section">
                  <div class="rule-section-head">
                    <div>
                      <h2 class="rule-section-title">1. Hồ sơ vận động viên & Hạng mục giới tính</h2>
                      <p class="rule-section-desc">Thông tin đồng bộ từ Strava dùng để phân bảng Nam/Nữ và tính mốc hoàn thành.</p>
                    </div>
                    <span class="badge badge-ok">${ICONS.check} Strava #48291044</span>
                  </div>

                  <div class="boards-grid">
                    <div class="field-block">
                      <label class="field-label" for="join-display-name">Tên hiển thị trên Bảng xếp hạng</label>
                      <input id="join-display-name" name="displayName" class="input-field no-icon" required maxlength="60" value="${jf.displayName}" />
                      <span class="field-help">Cập nhật qua PATCH /api/me · Hiển thị nội bộ CLB</span>
                    </div>

                    <div class="field-block">
                      <span class="field-label">Giới tính thi đấu (Bắt buộc để xếp bảng)</span>
                      <div class="sex-radio-grid">
                        <button type="button" class="choice-card ${jf.sex === 'M' ? 'selected' : ''}" data-join-sex="M">
                          <span class="font-bold text-sm">Bảng Nam (M)</span>
                          <span class="text-xs text-muted num">Mục tiêu: ${r.finishMinKmMale} km · ${r.finishMinDays} ngày</span>
                        </button>
                        <button type="button" class="choice-card ${jf.sex === 'F' ? 'selected' : ''}" data-join-sex="F">
                          <span class="font-bold text-sm">Bảng Nữ (F)</span>
                          <span class="text-xs text-muted num">Mục tiêu: ${r.finishMinKmFemale} km · ${r.finishMinDays} ngày</span>
                        </button>
                      </div>
                    </div>
                  </div>
                </div>

                <!-- Block 2: Team Selection (BR-01) -->
                <div class="rule-section">
                  <div class="rule-section-head">
                    <div>
                      <h2 class="rule-section-title">2. Chọn Đội thi đấu trong sự kiện (BR-01)</h2>
                      <p class="rule-section-desc">Mỗi VĐV thuộc tối đa 1 đội. Bạn được tự đổi đội trước mốc khoá đội 25/11/2026 - 23:59.</p>
                    </div>
                    <span class="badge badge-blue">event_participants.team_id</span>
                  </div>

                  <div class="team-choice-grid">
                    ${teamCounts.map(t => `
                      <button type="button" class="choice-card ${jf.teamId === t.id ? 'selected' : ''}" data-join-team="${t.id}">
                        <div class="flex-between w-full">
                          <span class="font-bold text-sm">${t.name}</span>
                          <span class="badge ${jf.teamId === t.id ? 'badge-blue' : 'badge-neutral'} num">${t.count} TV</span>
                        </div>
                        <div class="text-xs text-muted mt-2">Đội trưởng: ${t.captain}</div>
                        <div class="text-xs num" style="color:var(--brand-600);font-weight:600;margin-top:2px">
                          Đang tích luỹ: ${fmtKm(t.km)} km điểm
                        </div>
                      </button>
                    `).join('')}
                  </div>
                </div>

                <!-- Block 3: Backfill Notice & Mandatory Consents (docs/05 §7 & docs/10 §9) -->
                <div class="rule-section">
                  <div class="rule-section-head">
                    <div>
                      <h2 class="rule-section-title">3. Đồng bộ Backfill & Đồng ý điều khoản tham gia</h2>
                      <p class="rule-section-desc">Xác nhận quyền chia sẻ số liệu tổng hợp nội bộ CLB theo chính sách Strava API.</p>
                    </div>
                    <span class="badge badge-blue">POST /api/me/consent</span>
                  </div>

                  <div class="backfill-notice mb-4">
                    <span style="color:var(--brand-600);margin-top:2px">${ICONS.refresh}</span>
                    <div class="text-xs" style="color:var(--ink-secondary);line-height:1.55">
                      <strong style="color:var(--ink-primary)">Tự động tính các bài chạy từ đầu giải (count_before_join):</strong>
                      Ngay sau khi xác nhận, hệ thống tự động quét các hoạt động Strava hợp lệ của bạn trong khung giờ sự kiện và đưa lên Bảng xếp hạng trong vài giây.
                    </div>
                  </div>

                  <div class="form-stack">
                    <label class="consent-check-card">
                      <input type="checkbox" id="chk-consent-lb" ${jf.consentLeaderboard ? 'checked' : ''} />
                      <div class="text-xs" style="color:var(--ink-secondary);line-height:1.55">
                        <strong style="color:var(--ink-primary)">Đồng ý hiển thị số liệu tổng hợp trên BXH CLB:</strong>
                        Cho phép hiển thị tên, avatar, đội, tổng km hợp lệ và số ngày chạy cho thành viên CLB đã đăng nhập. Không hiển thị bản đồ GPS, nhịp tim hay tên hoạt động riêng tư. (Có thể rút lại bất cứ lúc nào khi huỷ kết nối Strava).
                      </div>
                    </label>

                    <label class="consent-check-card">
                      <input type="checkbox" id="chk-consent-ac" ${jf.consentAntiCheat ? 'checked' : ''} />
                      <div class="text-xs" style="color:var(--ink-secondary);line-height:1.55">
                        <strong style="color:var(--ink-primary)">Đồng ý thể lệ chấm điểm & quy chế chống gian lận:</strong>
                        Chấp thuận các ngưỡng kiểm tra tự động (Pace ${r.paceMax}–${r.paceMin}/km, ≥ ${r.minDistanceKm.toFixed(1)} km, hạn đồng bộ ${r.syncDeadlineHours}h, phân tích chỉ số dẫn xuất Strava Streams) và quyết định đối soát của Ban Tổ Chức.
                      </div>
                    </label>
                  </div>

                  ${jf.errorMsg ? `<div class="field-error mt-3">${jf.errorMsg}</div>` : ''}

                  <div style="margin-top:20px;padding-top:16px;border-top:1px solid var(--border-subtle);display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:12px">
                    <button type="button" class="btn btn-outline" data-action="back-from-join">Huỷ bỏ</button>
                    <button type="submit" class="btn btn-primary" style="padding:11px 22px">
                      ${ICONS.check}
                      <span>Xác nhận tham gia & Đồng bộ Strava</span>
                    </button>
                  </div>
                </div>
              </form>
            `}
          </div>

          <!-- Right Sticky Event Summary & Personal Rule Preview -->
          <aside class="side-stack">
            <div class="event-card" style="box-shadow:none">
              <div class="event-card-media">
                <span class="status-pill ${ev.status === 'upcoming' ? 'status-upcoming' : 'status-running'}">${ev.statusText}</span>
                ${renderEventArtwork(ev.artwork || 'dlpc50', ev.code)}
              </div>
              <div class="event-card-body">
                <span class="category-tag">${ev.category}</span>
                <h3 style="font-size:1.02rem;font-weight:800;margin-bottom:8px">${ev.name}</h3>
                <div class="text-xs text-muted mb-3">${ev.fullRange}</div>
                <div style="padding-top:12px;border-top:1px solid var(--border-subtle);display:flex;justify-content:space-between;font-size:0.8rem">
                  <span class="text-muted">Đã tham gia:</span>
                  <strong class="num">${fmtInt(ev.participants)} VĐV</strong>
                </div>
              </div>
            </div>

            <div class="side-card">
              <h3 class="side-card-title">Mục tiêu & Luật áp dụng cho bạn</h3>
              <div class="info-kv-list">
                <div class="info-kv-item">${ICONS.trophy} <span>Mục tiêu hoàn thành: <strong class="num">${targetGoalKm} km · ${r.finishMinDays} ngày</strong></span></div>
                <div class="info-kv-item">${ICONS.gauge} <span>Pace hợp lệ: <strong class="num">${r.paceMax} – ${r.paceMin} /km</strong></span></div>
                <div class="info-kv-item">${ICONS.route} <span>Tối thiểu mỗi bài: <strong class="num">≥ ${r.minDistanceKm.toFixed(1)} km</strong></span></div>
                <div class="info-kv-item">${ICONS.calendar} <span>Nhân điểm: <strong>Chủ nhật ×${r.sundayMultiplier}</strong> · Sync ≤ ${r.syncDeadlineHours}h</span></div>
                <div class="info-kv-item">${ICONS.shield} <span>Chính sách HR: <strong class="mono">${r.hrPolicy}</strong></span></div>
              </div>
              <div style="margin-top:14px;padding-top:12px;border-top:1px solid var(--border-subtle);display:flex;align-items:center;justify-content:space-between;font-size:0.75rem;font-weight:700;color:var(--strava-orange)">
                <span style="display:inline-flex;align-items:center;gap:5px">${ICONS.strava} POWERED BY STRAVA</span>
                <span class="mono" style="color:var(--ink-muted)">AES-GCM Token</span>
              </div>
            </div>
          </aside>
        </div>
      </div>
    `;
  }

  function openTeamChangeModal() {
    if (STATE.role === 'guest') {
      STATE.role = 'athlete';
      renderAll();
      showToast('Đã kết nối Strava OAuth', 'Đã đồng bộ hoạt động và mở quyền tham gia đội.');
      return;
    }
    openModal(`
      <h3 style="font-size:1.15rem;font-weight:800;margin-bottom:6px">Chọn / Đổi đội thi đấu (BR-01)</h3>
      <p class="text-xs text-muted mb-4">Vận động viên thuộc tối đa 1 đội trong mỗi sự kiện trước thời điểm khoá đội (team_lock_at).</p>
      <form id="change-team-form" class="form-stack">
        <div class="field-block">
          <label class="field-label" for="select-my-team">Đội trong giải</label>
          <select id="select-my-team" class="select-field">
            ${TEAMS.map(t => `<option value="${t.id}" ${t.id === STATE.myTeamId ? 'selected' : ''}>${t.name} (Đội trưởng: ${t.captain})</option>`).join('')}
          </select>
        </div>
        <div style="display:flex;justify-content:flex-end;gap:8px">
          <button type="button" class="btn btn-outline" data-action="close-modal">Huỷ</button>
          <button type="submit" class="btn btn-primary">Lưu đội thi đấu</button>
        </div>
      </form>
    `);
  }

  /* ── 10. Main Render Entry & Event Delegation ─────────────────────────── */
  function renderAll() {
    if (STATE.rulesDraftActive && STATE.page !== 'manage-form') restorePublicRules();
    renderChrome();
    const app = document.getElementById('app-root');
    if (!app) return;

    if (STATE.page === 'events') {
      app.innerHTML = renderEventsPage();
    } else if (STATE.page === 'join') {
      app.innerHTML = renderJoinEventPage();
    } else if (STATE.page === 'manage') {
      app.innerHTML = renderManageEventsPage();
    } else if (STATE.page === 'manage-form') {
      app.innerHTML = renderEventFormPage();
    } else if (STATE.page === 'activity-log') {
      app.innerHTML = renderActivityLogPage();
    } else if (STATE.page === 'activity') {
      app.innerHTML = renderActivityDetailPage();
    } else {
      app.innerHTML = renderEventDetailPage();
    }

    bindLiveInputs();
  }

  function bindLiveInputs() {
    const myActSearch = document.getElementById('my-act-search-input');
    if (myActSearch) {
      myActSearch.addEventListener('input', e => {
        STATE.myActivitySearch = e.target.value;
        STATE.myActivityPage = 1;
        const pos = e.target.selectionStart;
        renderAll();
        const next = document.getElementById('my-act-search-input');
        if (next) { next.focus(); next.setSelectionRange(pos, pos); }
      });
    }

    const myActSort = document.getElementById('my-act-sort-select');
    if (myActSort) {
      myActSort.addEventListener('change', e => {
        STATE.myActivitySort = e.target.value;
        STATE.myActivityPage = 1;
        renderAll();
      });
    }

    const myActPageSize = document.getElementById('my-act-pagesize');
    if (myActPageSize) {
      myActPageSize.addEventListener('change', e => {
        STATE.myActivityPageSize = Number(e.target.value) || 6;
        STATE.myActivityPage = 1;
        renderAll();
      });
    }

    const joinEvSel = document.getElementById('join-event-select');
    if (joinEvSel) {
      joinEvSel.addEventListener('change', e => {
        STATE.selectedEventSlug = e.target.value;
        STATE.joinForm.errorMsg = '';
        renderAll();
      });
    }

    const joinNameInp = document.getElementById('join-display-name');
    if (joinNameInp) {
      joinNameInp.addEventListener('input', e => {
        STATE.joinForm.displayName = e.target.value;
      });
    }

    const joinScopeChk = document.getElementById('join-scope-chk');
    if (joinScopeChk) {
      joinScopeChk.addEventListener('change', e => {
        STATE.joinForm.scopeReadAll = e.target.checked;
      });
    }

    const chkLb = document.getElementById('chk-consent-lb');
    if (chkLb) {
      chkLb.addEventListener('change', e => {
        STATE.joinForm.consentLeaderboard = e.target.checked;
        STATE.joinForm.errorMsg = '';
      });
    }

    const chkAc = document.getElementById('chk-consent-ac');
    if (chkAc) {
      chkAc.addEventListener('change', e => {
        STATE.joinForm.consentAntiCheat = e.target.checked;
        STATE.joinForm.errorMsg = '';
      });
    }

    const evSearch = document.getElementById('event-search-input');
    if (evSearch) {
      evSearch.addEventListener('input', e => {
        STATE.eventSearch = e.target.value;
        const pos = e.target.selectionStart;
        renderAll();
        const next = document.getElementById('event-search-input');
        if (next) { next.focus(); next.setSelectionRange(pos, pos); }
      });
    }

    const evStatus = document.getElementById('event-status-select');
    if (evStatus) {
      evStatus.addEventListener('change', e => {
        STATE.eventStatusFilter = e.target.value;
        renderAll();
      });
    }

    const logSearch = document.getElementById('log-search-input');
    if (logSearch) {
      logSearch.addEventListener('input', e => {
        STATE.logSearch = e.target.value;
        const pos = e.target.selectionStart;
        renderAll();
        const next = document.getElementById('log-search-input');
        if (next) { next.focus(); next.setSelectionRange(pos, pos); }
      });
    }
    const logStatus = document.getElementById('log-status-select');
    if (logStatus) logStatus.addEventListener('change', e => { STATE.logStatus = e.target.value; renderAll(); });
    const logTeam = document.getElementById('log-team-select');
    if (logTeam) logTeam.addEventListener('change', e => { STATE.logTeam = e.target.value; renderAll(); });

    const boardsSec = document.getElementById('boards-section');
    if (boardsSec && STATE.boardsDraft) {
      const onEdit = e => {
        const el = e.target;
        const bf = el.getAttribute && el.getAttribute('data-bd-field');
        const tf = el.getAttribute && el.getAttribute('data-team-field');
        if (bf) {
          const idx = Number(el.closest('[data-board-idx]').getAttribute('data-board-idx'));
          const b = STATE.boardsDraft.boards[idx];
          if (!b) return;
          b[bf] = (bf === 'goalKm' || bf === 'goalDays') ? (el.value === '' ? '' : Number(el.value)) : el.value;
          if (bf === 'format') {
            if (isTeamBoard(b)) { b.sexFilter = 'all'; if (b.goalKm === '') b.goalKm = 800; }
            renderAll();
          }
        } else if (tf) {
          const idx = Number(el.closest('[data-team-idx]').getAttribute('data-team-idx'));
          const t = STATE.boardsDraft.teams[idx];
          if (t) t[tf] = el.value;
        }
      };
      boardsSec.addEventListener('input', onEdit);
      boardsSec.addEventListener('change', onEdit);
    }

    const mgSearch = document.getElementById('manage-search-input');
    if (mgSearch) {
      mgSearch.addEventListener('input', e => {
        STATE.manageSearch = e.target.value;
        const pos = e.target.selectionStart;
        renderAll();
        const next = document.getElementById('manage-search-input');
        if (next) { next.focus(); next.setSelectionRange(pos, pos); }
      });
    }

    const bxhSearch = document.getElementById('bxh-search-input');
    if (bxhSearch) {
      bxhSearch.addEventListener('input', e => {
        STATE.bxhSearch = e.target.value;
        const pos = e.target.selectionStart;
        renderAll();
        const next = document.getElementById('bxh-search-input');
        if (next) { next.focus(); next.setSelectionRange(pos, pos); }
      });
    }

    const bxhSex = document.getElementById('bxh-sex-select');
    if (bxhSex) {
      bxhSex.addEventListener('change', e => {
        STATE.bxhSexFilter = e.target.value;
        renderAll();
      });
    }

    const bxhTeam = document.getElementById('bxh-team-select');
    if (bxhTeam) {
      bxhTeam.addEventListener('change', e => {
        STATE.bxhTeamFilter = e.target.value;
        renderAll();
      });
    }

    const toggleBlocked = document.getElementById('toggle-show-blocked');
    if (toggleBlocked) {
      toggleBlocked.addEventListener('change', e => {
        STATE.showBlockedOnBxh = e.target.checked;
        renderAll();
      });
    }

    const eventForm = document.getElementById('event-form');
    if (eventForm) {
      const saveDraft = () => { STATE.manageDraft = serializeEventForm(eventForm); };
      eventForm.addEventListener('input', saveDraft);
      eventForm.addEventListener('change', saveDraft);
    }

    const rulesForm = document.getElementById('admin-rules-form');
    if (rulesForm) {
      const syncRulesFromDom = () => {
        const fd = new FormData(rulesForm);
        const r = STATE.rulesConfig;
        r.paceMin = String(fd.get('paceMin') || '03:30');
        r.paceMax = String(fd.get('paceMax') || '15:00');
        r.minDistanceKm = Number(fd.get('minDistanceKm') || 1);
        r.paceBasis = String(fd.get('paceBasis') || 'moving_time');
        const nextWalk = rulesForm.elements.walkEnabled ? rulesForm.elements.walkEnabled.checked : false;
        const walkChanged = nextWalk !== r.walkEnabled;
        r.walkEnabled = nextWalk;
        if (fd.has('walkPaceMin')) r.walkPaceMin = String(fd.get('walkPaceMin') || '06:00');
        if (fd.has('walkPaceMax')) r.walkPaceMax = String(fd.get('walkPaceMax') || '20:00');
        if (fd.has('walkMinDistanceKm')) r.walkMinDistanceKm = Number(fd.get('walkMinDistanceKm') || 1);

        r.finishMinDays = Number(fd.get('finishMinDays') || 12);
        r.finishMinKmMale = Number(fd.get('finishMinKmMale') || 72);
        r.finishMinKmFemale = Number(fd.get('finishMinKmFemale') || 60);
        r.finishKmBasis = String(fd.get('finishKmBasis') || 'total_km');
        const rawCap = String(fd.get('dailyCapKm') ?? '').trim();
        r.dailyCapKm = rawCap === '' ? '' : Number(rawCap);
        r.sundayMultiplier = Number(fd.get('sundayMultiplier') || 1);
        r.reviewCounts = rulesForm.elements.reviewCounts ? rulesForm.elements.reviewCounts.checked : false;

        r.rejectManual = rulesForm.elements.rejectManual ? rulesForm.elements.rejectManual.checked : true;
        r.requireGps = rulesForm.elements.requireGps ? rulesForm.elements.requireGps.checked : true;
        r.allowTrainer = rulesForm.elements.allowTrainer ? rulesForm.elements.allowTrainer.checked : false;
        r.dedupeEnabled = rulesForm.elements.dedupeEnabled ? rulesForm.elements.dedupeEnabled.checked : true;
        r.syncDeadlineHours = Number(fd.get('syncDeadlineHours') || 72);
        r.dedupeOverlapRatio = Number(fd.get('dedupeOverlapRatio') || 0.5);
        const rawWearable = String(fd.get('wearableRequiredAboveKm') ?? '').trim();
        r.wearableRequiredAboveKm = rawWearable === '' ? '' : Number(rawWearable);

        r.fastestSplitPace = String(fd.get('fastestSplitPace') || '03:00');
        r.maxSpeedKmh = Number(fd.get('maxSpeedKmh') || 25);
        r.fetchStreams = String(fd.get('fetchStreams') || 'always');
        r.hrPolicy = String(fd.get('hrPolicy') || 'top_n');
        r.suspectAction = String(fd.get('suspectAction') || 'flag_only');
        r.riskReviewThreshold = Number(fd.get('riskReviewThreshold') || 25);
        r.suspectThreshold = Number(fd.get('suspectThreshold') || 60);
        r.publicBlockedDisplay = String(fd.get('publicBlockedDisplay') || 'badge');
        r.activityLogVisibility = String(fd.get('activityLogVisibility') || 'summary');

        rulesForm.querySelectorAll('[data-sd-idx]').forEach(inp => {
          const idx = Number(inp.getAttribute('data-sd-idx'));
          const field = inp.getAttribute('data-sd-field');
          if (r.specialDates[idx]) {
            r.specialDates[idx][field] = field === 'mult' ? Number(inp.value || 1) : inp.value;
          }
        });

        const pre = document.getElementById('rules-json-live-pre');
        if (pre) {
          pre.textContent = JSON.stringify(buildRulesJsonPayload(r), null, 2);
        }
        if (walkChanged) {
          renderAll();
        }
      };

      rulesForm.addEventListener('input', syncRulesFromDom);
      rulesForm.addEventListener('change', syncRulesFromDom);
      rulesForm.addEventListener('submit', e => { e.preventDefault(); });
    }
  }

  /* Simulate Strava Webhook -> Rule Engine -> Durable Object WS Broadcast */
  function simulateLiveStravaWebhook() {
    if (STATE.eventFinalized) {
      showToast('Giải đã Finalize (BR-15)', 'Sau khi chốt giải, mọi Webhook Strava mới không làm thay đổi kết quả.');
      return;
    }
    const candidates = ATHLETES.filter(a => !a.blocked);
    const pick = candidates[Math.floor(Math.random() * Math.min(6, candidates.length))];
    const addedKm = Number((4.5 + Math.random() * 6.8).toFixed(1));
    pick.totalKm = Number((pick.totalKm + addedKm).toFixed(1));
    pick.pointsKm = Number((pick.pointsKm + addedKm).toFixed(1));
    pick.delta = (pick.delta || 0) + 1;
    getSelectedEvent().totalKm = Number((getSelectedEvent().totalKm + addedKm).toFixed(1));
    getSelectedEvent().activitiesCount += 1;
    STATE.lastHighlightedUserId = pick.id;

    renderAll();
    showToast(
      `Webhook Strava · ${pick.name} +${fmtKm(addedKm)} km`,
      'Rule Engine: Hợp lệ -> Durable Object phát snapshot BXH mới qua WebSocket.'
    );
    setTimeout(() => { STATE.lastHighlightedUserId = null; }, 1600);
  }

  document.addEventListener('click', e => {
    const target = e.target;

    // Close modal on backdrop
    if (target.getAttribute && target.getAttribute('data-close-backdrop') === 'true') {
      closeModal();
      return;
    }

    const roleBtn = target.closest('[data-role-btn]');
    if (roleBtn) {
      const nextRole = roleBtn.getAttribute('data-role-btn');
      STATE.role = nextRole;
      if (nextRole === 'admin') {
        STATE.page = 'manage';
      } else if (STATE.page === 'manage' || STATE.page === 'manage-form') {
        STATE.page = 'event-detail';
      }
      renderAll();
      return;
    }

    const navBtn = target.closest('[data-nav-target]');
    if (navBtn) {
      const dest = navBtn.getAttribute('data-nav-target');
      if (dest === 'events') {
        STATE.page = 'events';
      } else if (dest === 'leaderboard') {
        STATE.page = 'event-detail';
        STATE.eventTab = 'boards';
        STATE.boardView = 'detail';
      } else if (dest === 'me') {
        STATE.page = 'event-detail';
        STATE.eventTab = 'me';
      } else if (dest === 'log') {
        STATE.page = 'activity-log';
      } else if (dest === 'manage') {
        STATE.role = 'admin';
        STATE.page = 'manage';
      }
      window.scrollTo({ top: 0, behavior: 'smooth' });
      renderAll();
      return;
    }

    const manageEdit = target.closest('[data-manage-edit]');
    if (manageEdit) { openEventForm(manageEdit.getAttribute('data-manage-edit')); return; }

    const manageDup = target.closest('[data-manage-dup]');
    if (manageDup) {
      const src = EVENTS.find(x => x.slug === manageDup.getAttribute('data-manage-dup'));
      if (src) {
        const copy = Object.assign({}, src, {
          slug: uniqueSlug(src.slug + '-ban-sao'),
          code: uniqueCode(src.code + '-COPY'),
          name: src.name + ' (Bản sao)',
          status: 'draft', statusText: 'Bản nháp', published: false, featured: false,
          participants: 0, totalKm: 0, activitiesCount: 0,
          rules: cloneRules(getEventRules(src))
        });
        EVENTS.unshift(copy);
        showToast('Đã nhân bản sự kiện', `${copy.code} được tạo ở trạng thái Bản nháp, kèm toàn bộ rules_json.`);
        renderAll();
      }
      return;
    }

    const managePub = target.closest('[data-manage-publish]');
    if (managePub) {
      const ev = EVENTS.find(x => x.slug === managePub.getAttribute('data-manage-publish'));
      if (ev) {
        const goPublic = ev.published === false;
        ev.published = goPublic;
        if (goPublic && ev.status === 'draft') { applyAutoStatus(ev); }
        if (!goPublic) { ev.status = 'draft'; ev.statusText = 'Bản nháp'; }
        showToast(goPublic ? 'Đã xuất bản sự kiện' : 'Đã gỡ về Bản nháp', goPublic ? `${ev.code} hiển thị trên trang Sự kiện cho mọi thành viên.` : `${ev.code} đã ẩn khỏi trang Sự kiện công khai.`);
        renderAll();
      }
      return;
    }

    const manageBlock = target.closest('[data-manage-block]');
    if (manageBlock) { openBlockEventModal(manageBlock.getAttribute('data-manage-block')); return; }

    const manageUnblock = target.closest('[data-manage-unblock]');
    if (manageUnblock) {
      const ev = EVENTS.find(x => x.slug === manageUnblock.getAttribute('data-manage-unblock'));
      if (ev) {
        openDecisionModal({
          title: `Mở khoá sự kiện ${ev.code}`,
          intro: ev.blockedReason ? `Lý do khoá trước đó: "${esc(ev.blockedReason)}"` : '',
          effects: ['Sự kiện hiển thị công khai trở lại.', 'Nhận webhook Strava và chấm bù các hoạt động tồn đọng.', 'BXH được cập nhật và phát snapshot mới.'],
          presets: ['Đã rà soát xong, không có vi phạm.', 'Đã sửa thể lệ/luật, tiếp tục sự kiện.'],
          confirmLabel: 'Mở khoá sự kiện',
          onConfirm: reason => {
            logDecision('unblock_event', ev.code, reason, { eventSlug: ev.slug });
            ev.status = ev.statusBeforeBlock || 'running';
            ev.statusText = STATUS_META[ev.status].text;
            ev.blockedReason = '';
            ev.statusBeforeBlock = '';
            showToast('Đã mở khoá sự kiện', `${ev.code} nhận webhook trở lại; lý do đã lưu vào nhật ký.`);
          }
        });
      }
      return;
    }

    const manageExpire = target.closest('[data-manage-expire]');
    if (manageExpire) { openExpireEventModal(manageExpire.getAttribute('data-manage-expire')); return; }

    const manageRules = target.closest('[data-manage-rules]');
    if (manageRules) { openEventForm(manageRules.getAttribute('data-manage-rules'), 'rules'); return; }

    if (target.closest('[data-board-add]') && STATE.boardsDraft) {
      const n = STATE.boardsDraft.boards.length + 1;
      let id = `bang-${n}`;
      while (STATE.boardsDraft.boards.some(b => b.id === id)) id += 'x';
      STATE.boardsDraft.boards.push({ id, name: `Bảng thi đấu ${n}`, sport: '', format: 'Cá nhân', sexFilter: 'all', goalKm: '', goalDays: '', participants: 0 });
      renderAll();
      return;
    }
    const boardDel = target.closest('[data-board-del]');
    if (boardDel && STATE.boardsDraft) {
      if (STATE.boardsDraft.boards.length > 1) STATE.boardsDraft.boards.splice(Number(boardDel.getAttribute('data-board-del')), 1);
      renderAll();
      return;
    }
    if (target.closest('[data-team-add]') && STATE.boardsDraft) {
      const n = STATE.boardsDraft.teams.length + 1;
      STATE.boardsDraft.teams.push({ id: `t${Date.now() % 100000}${n}`, name: '', captain: '' });
      renderAll();
      return;
    }
    const teamDel = target.closest('[data-team-del]');
    if (teamDel && STATE.boardsDraft) {
      STATE.boardsDraft.teams.splice(Number(teamDel.getAttribute('data-team-del')), 1);
      renderAll();
      return;
    }

    const manageOps = target.closest('[data-manage-ops]');
    if (manageOps) { openEventForm(manageOps.getAttribute('data-manage-ops'), 'review'); return; }

    const manageFilter = target.closest('[data-manage-filter]');
    if (manageFilter) {
      STATE.manageStatus = manageFilter.getAttribute('data-manage-filter');
      renderAll();
      return;
    }

    const formTab = target.closest('[data-form-tab]');
    if (formTab) {
      STATE.manageFormTab = formTab.getAttribute('data-form-tab');
      window.scrollTo({ top: 0, behavior: 'smooth' });
      renderAll();
      return;
    }

    const openAct = target.closest('[data-open-activity]');
    if (openAct) {
      const label = STATE.page === 'manage-form' ? 'Quản lý sự kiện' : STATE.page === 'activity-log' ? 'Nhật ký hoạt động' : 'Nhật ký của tôi';
      STATE.activityReturn = { page: STATE.page, tab: STATE.eventTab, label };
      STATE.activityId = Number(openAct.getAttribute('data-open-activity'));
      STATE.page = 'activity';
      window.scrollTo({ top: 0, behavior: 'smooth' });
      renderAll();
      return;
    }

    const presetChip = target.closest('[data-reason-preset]');
    if (presetChip) {
      const ta = document.getElementById('decision-reason');
      if (ta) { ta.value = presetChip.getAttribute('data-reason-preset'); ta.focus(); document.getElementById('decision-error').classList.add('hidden'); }
      return;
    }

    const actOverride = target.closest('[data-act-override]');
    if (actOverride) {
      askOverrideActivity(actOverride.getAttribute('data-act-override'), actOverride.getAttribute('data-act-val'));
      return;
    }

    const openEv = target.closest('[data-open-event]');
    if (openEv) {
      STATE.selectedEventSlug = openEv.getAttribute('data-open-event');
      restorePublicRules();
      STATE.page = 'event-detail';
      STATE.eventTab = 'overview';
      window.scrollTo({ top: 0, behavior: 'smooth' });
      renderAll();
      return;
    }

    const evTab = target.closest('[data-event-tab]');
    if (evTab) {
      const tab = evTab.getAttribute('data-event-tab');
      STATE.eventTab = tab;
      if (tab === 'boards') {
        // Toggle between Image 5 (boards list) and Image 1 (board detail) smoothly
        STATE.boardView = 'list';
      }
      renderAll();
      return;
    }

    const boardCard = target.closest('[data-select-board]');
    if (boardCard) {
      const bId = boardCard.getAttribute('data-select-board');
      STATE.selectedBoardId = bId;
      STATE.boardView = 'detail';
      const pickedBoard = eventBoards(getSelectedEvent()).find(x => x.id === bId);
      STATE.bxhMode = pickedBoard && isTeamBoard(pickedBoard) ? 'team' : 'individual';
      renderAll();
      return;
    }

    const bxhModeBtn = target.closest('[data-bxh-mode]');
    if (bxhModeBtn) {
      STATE.bxhMode = bxhModeBtn.getAttribute('data-bxh-mode');
      renderAll();
      return;
    }

    const teamSortBtn = target.closest('[data-team-sort]');
    if (teamSortBtn) {
      STATE.teamSort = teamSortBtn.getAttribute('data-team-sort');
      renderAll();
      return;
    }

    const openTeamRow = target.closest('[data-open-team]');
    if (openTeamRow) {
      openTeamDetailModal(openTeamRow.getAttribute('data-open-team'));
      return;
    }

    const actFilterBtn = target.closest('[data-act-filter]');
    if (actFilterBtn) {
      STATE.myActivityFilter = actFilterBtn.getAttribute('data-act-filter');
      STATE.myActivityPage = 1;
      renderAll();
      return;
    }

    const actPageBtn = target.closest('[data-act-page]');
    if (actPageBtn && !actPageBtn.disabled) {
      STATE.myActivityPage = Number(actPageBtn.getAttribute('data-act-page')) || 1;
      renderAll();
      return;
    }

    const explainBtn = target.closest('[data-explain-activity]');
    if (explainBtn) {
      const actId = explainBtn.getAttribute('data-explain-activity');
      openModal(`
        <h3 style="font-size:1.1rem;font-weight:800;margin-bottom:6px">Gửi giải trình hoạt động #${actId}</h3>
        <p class="text-xs text-muted mb-4">Hoạt động đang ở trạng thái Review (SPLIT_TOO_FAST). Gửi ghi chú để BTC đối chiếu với Strava gốc.</p>
        <form id="explain-act-form" class="form-stack">
          <textarea class="textarea-field" required placeholder="Ví dụ: Km số 4 chạy đổ dốc cầu nên tốc độ nhanh hơn bình thường, nhịp tim vẫn tăng đều..."></textarea>
          <div style="display:flex;justify-content:flex-end;gap:8px">
            <button type="button" class="btn btn-outline" data-action="close-modal">Huỷ</button>
            <button type="submit" class="btn btn-primary">Gửi BTC duyệt</button>
          </div>
        </form>
      `);
      return;
    }

    const overrideBtn = target.closest('[data-override-act]');
    if (overrideBtn) {
      askOverrideActivity(overrideBtn.getAttribute('data-override-act'), overrideBtn.getAttribute('data-override-val'));
      return;
    }

    const clearSuspectBtn = target.closest('[data-clear-suspect]');
    if (clearSuspectBtn) {
      const uid = Number(clearSuspectBtn.getAttribute('data-clear-suspect'));
      const sus = SUSPECT_USERS.find(x => x.userId === uid);
      if (sus) {
        openDecisionModal({
          title: `Bỏ qua cờ nghi vấn của ${sus.name}`,
          intro: `Điểm nghi vấn hiện tại: <strong>${sus.score}/100</strong> (${sus.level.toUpperCase()}).`,
          effects: [
            `Các pattern đang có (${sus.patterns.map(p => esc(p.split(' ')[0])).join(', ')}) được đánh dấu "đã xem, bình thường": <strong>không cộng điểm lại trong 14 ngày</strong>, tránh cờ đi cờ lại cùng một lý do.`,
            'Hồ sơ chuyển sang "Đã bỏ qua" và rời hàng chờ. VĐV không bị chặn; hoạt động đang "Cần duyệt" vẫn phải duyệt riêng.',
            'Pattern khác hoặc mới vượt ngưỡng trong 14 ngày vẫn cộng điểm và mở lại hồ sơ. Hết 14 ngày, pattern đã bỏ qua được tính lại bình thường.'
          ],
          presets: ['Đã xem xét, tín hiệu do thiết bị/GPS, không có gian lận.', 'VĐV đã giải trình, chấp nhận.', 'Điểm nghi vấn chỉ do một sự kiện đơn lẻ, theo dõi thêm.'],
          confirmLabel: 'Bỏ qua 14 ngày',
          onConfirm: reason => {
            sus.status = 'cleared';
            sus.clearReason = reason;
            logDecision('clear_suspect', sus.name, reason);
            showToast(`Đã bỏ qua cờ nghi vấn cho ${sus.name}`, 'Đã lưu lý do vào nhật ký quyết định; miễn cộng điểm 14 ngày.');
          }
        });
      }
      return;
    }

    const openBlockBtn = target.closest('[data-open-block-user]');
    if (openBlockBtn) {
      openBlockUserModal(openBlockBtn.getAttribute('data-open-block-user'));
      return;
    }

    const unblockBtn = target.closest('[data-unblock-user]');
    if (unblockBtn) {
      const uid = Number(unblockBtn.getAttribute('data-unblock-user'));
      const u = ATHLETES.find(x => x.id === uid);
      if (u) {
        openDecisionModal({
          title: `Gỡ chặn ${u.name}`,
          intro: `Km đang bị loại: <strong>${fmtKm(u.pointsKm)} km</strong>.`,
          effects: ['Hệ thống chấm lại hoạt động và phục hồi thứ hạng BXH, km đội.', 'VĐV được tham gia/đổi đội trở lại.', 'Bản ghi chặn được giữ lại trong nhật ký.'],
          presets: ['Đã xác minh, chặn nhầm.', 'VĐV đã khắc phục, cho phép quay lại.', 'Hết thời hạn xử lý theo thể lệ.'],
          confirmLabel: 'Gỡ chặn & chấm lại',
          onConfirm: reason => {
            u.blocked = false;
            u.unblockReason = reason;
            logDecision('unblock_user', u.name, reason);
            showToast(`Đã gỡ chặn ${u.name}`, 'Đã chấm lại, phục hồi BXH + km đội và lưu lý do.');
          }
        });
      }
      return;
    }

    const resolveAppealBtn = target.closest('[data-resolve-appeal]');
    if (resolveAppealBtn) {
      const apId = Number(resolveAppealBtn.getAttribute('data-resolve-appeal'));
      const decision = resolveAppealBtn.getAttribute('data-decision');
      const ap = APPEALS.find(x => x.id === apId);
      if (ap) {
        const accept = decision === 'accepted';
        openDecisionModal({
          title: `${accept ? 'Chấp nhận' : 'Từ chối'} kháng nghị của ${ap.athleteName}`,
          intro: `"${esc(ap.message)}"`,
          effects: accept
            ? ['Gỡ chặn VĐV và chấm lại, phục hồi BXH.', 'Kháng nghị đóng lại (BR-20: admin xử lý phải khác admin đã chặn).', 'VĐV nhận thông báo kèm lý do của BTC.']
            : ['Giữ nguyên quyết định chặn.', 'Kháng nghị đóng lại; VĐV nhận thông báo kèm lý do của BTC.'],
          presets: accept
            ? ['Bằng chứng giải trình hợp lý, đã đối chiếu Strava.', 'Chặn ban đầu thiếu căn cứ.']
            : ['Giải trình không khớp dữ liệu stream.', 'Vi phạm thể lệ đã được xác minh, giữ nguyên.'],
          confirmLabel: accept ? 'Chấp nhận & gỡ chặn' : 'Từ chối kháng nghị',
          danger: !accept,
          onConfirm: reason => {
            ap.status = decision;
            ap.resolveReason = reason;
            if (accept) {
              const u = ATHLETES.find(x => x.id === ap.userId);
              if (u) u.blocked = false;
              STATE.myAppealStatus = null;
            }
            logDecision('resolve_appeal', ap.athleteName, reason, { result: decision });
            showToast(accept ? 'Đã chấp nhận kháng nghị & Gỡ chặn' : 'Đã từ chối kháng nghị', 'Đã lưu lý do vào nhật ký quyết định.');
          }
        });
      }
      return;
    }

    const joinSexBtn = target.closest('[data-join-sex]');
    if (joinSexBtn) {
      STATE.joinForm.sex = joinSexBtn.getAttribute('data-join-sex');
      renderAll();
      return;
    }

    const joinTeamBtn = target.closest('[data-join-team]');
    if (joinTeamBtn) {
      STATE.joinForm.teamId = joinTeamBtn.getAttribute('data-join-team');
      renderAll();
      return;
    }

    const removeSdBtn = target.closest('[data-remove-sd]');
    if (removeSdBtn) {
      const idx = Number(removeSdBtn.getAttribute('data-remove-sd'));
      STATE.rulesConfig.specialDates.splice(idx, 1);
      renderAll();
      return;
    }

    const actBtn = target.closest('[data-action]');
    if (!actBtn) return;
    const action = actBtn.getAttribute('data-action');

    switch (action) {
      case 'add-special-date':
        STATE.rulesConfig.specialDates.push({ date: '2026-11-30', mult: 2, note: 'Ngày bế mạc giải' });
        renderAll();
        break;
      case 'copy-rules-json': {
        const jsonTxt = JSON.stringify(buildRulesJsonPayload(STATE.rulesConfig), null, 2);
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(jsonTxt).catch(() => {});
        }
        showToast('Đã sao chép events.rules_json', 'JSON hợp lệ với Zod schema sẵn sàng lưu vào D1.');
        break;
      }
      case 'reset-rules-default':
        Object.assign(STATE.rulesConfig, {
          paceMin: '03:30',
          paceMax: '15:00',
          minDistanceKm: 1.0,
          walkEnabled: false,
          walkPaceMin: '06:00',
          walkPaceMax: '20:00',
          walkMinDistanceKm: 1.0,
          paceBasis: 'moving_time',
          rejectManual: true,
          requireGps: true,
          allowTrainer: false,
          syncDeadlineHours: 72,
          dedupeEnabled: true,
          dedupeOverlapRatio: 0.5,
          wearableRequiredAboveKm: 500,
          reviewCounts: false,
          dailyCapKm: '',
          sundayMultiplier: 2,
          specialDates: [{ date: '2026-11-21', mult: 1.5, note: 'Ngày khai mạc giải' }],
          finishMinDays: 12,
          finishMinKmMale: 72,
          finishMinKmFemale: 60,
          finishMinKmDefault: 60,
          finishKmBasis: 'total_km',
          splitCheckEnabled: true,
          fastestSplitPace: '03:00',
          maxSpeedKmh: 25,
          fetchStreams: 'always',
          hrPolicy: 'top_n',
          riskReviewThreshold: 25,
          suspectThreshold: 60,
          suspectAction: 'flag_only',
          publicBlockedDisplay: 'badge',
          activityLogVisibility: 'summary'
        });
        renderAll();
        showToast('Đã khôi phục mặc định UpRace', 'Toàn bộ tham số Rule Engine trở về cấu hình chuẩn CLB.');
        break;
      case 'simulate-webhook':
        simulateLiveStravaWebhook();
        break;
      case 'featured-prev': {
        const len = EVENTS.filter(x => x.featured).length;
        STATE.featuredOffset = (STATE.featuredOffset - 1 + len) % len;
        renderAll();
        break;
      }
      case 'featured-next': {
        const len = EVENTS.filter(x => x.featured).length;
        STATE.featuredOffset = (STATE.featuredOffset + 1) % len;
        renderAll();
        break;
      }
      case 'reset-event-filters':
        STATE.eventSearch = '';
        STATE.eventStatusFilter = 'all';
        renderAll();
        break;
      case 'reset-bxh-filters':
        STATE.bxhSearch = '';
        STATE.bxhSexFilter = 'all';
        STATE.bxhTeamFilter = 'all';
        renderAll();
        break;
      case 'go-events-list':
        STATE.page = 'events';
        renderAll();
        break;
      case 'back-to-boards-list':
        STATE.boardView = 'list';
        renderAll();
        break;
      case 'toggle-timeline':
        STATE.timelineExpanded = !STATE.timelineExpanded;
        renderAll();
        break;
      case 'refresh-bxh-skeleton':
        STATE.isLoadingSkeleton = true;
        renderAll();
        setTimeout(() => {
          STATE.isLoadingSkeleton = false;
          renderAll();
          showToast('BXH đã đồng bộ mới nhất', 'Snapshot version #1849 từ Durable Object LeaderboardRoom.');
        }, 550);
        break;
      case 'connect-strava-now':
      case 'open-strava-login': {
        const chk = document.getElementById('guest-consent-chk');
        if (chk && !chk.checked) {
          showToast('Cần đồng ý điều khoản CLB', 'Vui lòng tích chọn đồng ý chia sẻ số liệu tổng hợp trước khi kết nối Strava.');
          return;
        }
        STATE.role = 'athlete';
        renderAll();
        showToast('Kết nối Strava thành công', 'Đã lưu token mã hoá AES-GCM và chạy backfill hoạt động.');
        break;
      }
      case 'go-my-progress':
        STATE.page = 'event-detail';
        STATE.eventTab = 'me';
        renderAll();
        break;
      case 'reset-my-act-filters':
        STATE.myActivityFilter = 'all';
        STATE.myActivitySearch = '';
        STATE.myActivityPage = 1;
        renderAll();
        break;
      case 'resync-7days':
        showToast('Đang đồng bộ lại 7 ngày gần nhất', 'Đã kiểm tra GET /athlete/activities (Giới hạn 1 lần / 10 phút).');
        break;
      case 'open-appeal-modal':
        openAppealModal();
        break;
      case 'open-team-change-modal':
        openTeamChangeModal();
        break;
      case 'share-event':
        showToast('Đã sao chép liên kết sự kiện', `https://race.tenclb.vn/events/${STATE.selectedEventSlug}`);
        break;
      case 'contact-organizer':
        showToast('Liên hệ Ban Tổ Chức CLB', 'Kênh hỗ trợ nội bộ CLB: Nhóm Zalo/Telegram BTC Chuyên môn.');
        break;
      case 'admin-reevaluate-all': {
        const cur = EVENTS.find(x => x.slug === STATE.manageFormSlug);
        if (!cur) break;
        openDecisionModal({
          title: `Chấm lại toàn giải ${cur.code}`,
          intro: `Áp dụng lại luật hiện tại cho ${cur.participants} VĐV.`,
          effects: ['Rule Engine chạy lại hàm evaluate() cho mọi hoạt động.', 'BXH có thể thay đổi; override thủ công của admin vẫn được giữ.', 'Ghi nhật ký kèm số hoạt động thay đổi.'],
          presets: ['Vừa chỉnh luật (pace/hệ số), cần áp dụng lại.', 'Đồng bộ lại sau sự cố webhook.'],
          confirmLabel: 'Chấm lại toàn giải',
          onConfirm: reason => {
            logDecision('reevaluate_event', cur.code, reason, { eventSlug: cur.slug });
            showToast(`Đã chấm lại toàn bộ ${cur.participants} VĐV`, 'CPU Worker 14.2 ms · D1 batch thành công · lý do đã lưu.');
          }
        });
        break;
      }
      case 'admin-export-csv': {
        const cur = EVENTS.find(x => x.slug === STATE.manageFormSlug);
        showToast('Đã xuất kết quả CSV', `Tệp ${cur ? cur.slug : 'su-kien'}-standings.csv đã sẵn sàng tải xuống.`);
        break;
      }
      case 'admin-toggle-finalize': {
        const cur = EVENTS.find(x => x.slug === STATE.manageFormSlug);
        if (!cur) break;
        const fin = isFinalized(cur);
        openDecisionModal({
          title: fin ? `Mở khoá giải ${cur.code}` : `Chốt kết quả giải ${cur.code}`,
          intro: fin ? 'Giải đang được chốt (Finalized).' : 'Khoá kết quả và đóng băng BXH.',
          effects: fin
            ? ['Webhook Strava tiếp tục cập nhật BXH.', 'Kết quả đã công bố có thể thay đổi; cần thông báo VĐV.', 'Bắt buộc ghi lý do mở khoá (BR-15).']
            : ['BXH đóng băng; webhook mới không thay đổi kết quả (BR-15).', 'Sẵn sàng xuất CSV và công bố giải thưởng.', 'Chỉ admin mới mở khoá lại, kèm lý do.'],
          presets: fin
            ? ['Phát hiện sai sót cần chấm lại.', 'Xử lý kháng nghị sau khi chốt.']
            : ['Đã đối soát xong hoạt động và kháng nghị.', 'Hết hạn ân hạn đồng bộ, chốt kết quả theo kế hoạch.'],
          confirmLabel: fin ? 'Mở khoá giải' : 'Chốt giải',
          danger: fin,
          onConfirm: reason => {
            if (cur.slug === OPS_SLUG) STATE.eventFinalized = !fin; else cur.finalized = !fin;
            logDecision(fin ? 'unfinalize_event' : 'finalize_event', cur.code, reason, { eventSlug: cur.slug });
            showToast(fin ? 'Đã mở khoá giải đấu' : 'Đã khoá & Chốt kết quả giải (Finalized)', 'Đã lưu lý do vào nhật ký quyết định.');
          }
        });
        break;
      }
      case 'activity-back': {
        const r = STATE.activityReturn || { page: 'activity-log', tab: STATE.eventTab };
        if (r.page === 'manage-form') { openEventForm(STATE.manageFormSlug, STATE.manageFormTab); break; }
        STATE.page = r.page; STATE.eventTab = r.tab;
        window.scrollTo({ top: 0, behavior: 'smooth' });
        renderAll();
        break;
      }
      case 'manage-create':
        openEventForm('');
        break;
      case 'manage-back':
        STATE.page = 'manage';
        window.scrollTo({ top: 0, behavior: 'smooth' });
        renderAll();
        break;
      case 'manage-reset-filters':
        STATE.manageSearch = '';
        STATE.manageStatus = 'all';
        renderAll();
        break;
      case 'go-join-screen':
        STATE.page = 'join';
        STATE.joinForm.errorMsg = '';
        window.scrollTo({ top: 0, behavior: 'smooth' });
        renderAll();
        break;
      case 'back-from-join':
        STATE.page = 'event-detail';
        renderAll();
        break;
      case 'join-connect-strava':
        STATE.role = 'athlete';
        renderAll();
        showToast(
          'Đã xác thực OAuth Strava',
          `Scope cấp phép: read${STATE.joinForm.scopeReadAll ? ',activity:read_all' : ',activity:read'} -> Tiếp tục chọn đội.`
        );
        break;
      case 'reset-join-demo': {
        const curEv = getSelectedEvent();
        STATE.joinedEventSlugs = STATE.joinedEventSlugs.filter(s => s !== curEv.slug);
        STATE.joinForm.consentAntiCheat = false;
        STATE.joinForm.errorMsg = '';
        renderAll();
        break;
      }
      case 'leave-upcoming-event': {
        const curEv = getSelectedEvent();
        STATE.joinedEventSlugs = STATE.joinedEventSlugs.filter(s => s !== curEv.slug);
        if (curEv.participants > 0) curEv.participants -= 1;
        renderAll();
        showToast('Đã huỷ đăng ký sự kiện (POST /leave)', 'Bạn có thể đăng ký lại bất cứ lúc nào trước khi giải kết thúc.');
        break;
      }
      case 'go-bxh-after-join':
        STATE.page = 'event-detail';
        STATE.eventTab = 'boards';
        STATE.boardView = 'detail';
        STATE.selectedBoardId = STATE.joinForm.sex === 'F' ? 'women-individual' : 'men-individual';
        renderAll();
        break;
      case 'close-modal':
        closeModal();
        break;
    }
  });

  document.addEventListener('submit', e => {
    if (e.target.id === 'join-event-form') {
      e.preventDefault();
      const jf = STATE.joinForm;
      const cleanName = String(jf.displayName || '').trim();
      if (cleanName.length < 2) {
        jf.errorMsg = 'Vui lòng nhập tên hiển thị hợp lệ (tối thiểu 2 ký tự).';
        renderAll();
        return;
      }
      if (!jf.consentLeaderboard || !jf.consentAntiCheat) {
        jf.errorMsg = 'Bạn cần tích chọn đồng ý cả 2 mục điều khoản chia sẻ dữ liệu CLB và thể lệ chống gian lận trước khi tham gia.';
        renderAll();
        return;
      }

      jf.errorMsg = '';
      jf.submitting = true;
      renderAll();

      setTimeout(() => {
        const curEv = getSelectedEvent();
        jf.submitting = false;
        if (!STATE.joinedEventSlugs.includes(curEv.slug)) {
          STATE.joinedEventSlugs.push(curEv.slug);
          curEv.participants += 1;
        }
        STATE.myTeamId = jf.teamId;
        const me = ATHLETES.find(a => a.isMe);
        if (me) {
          me.name = cleanName;
          me.sex = jf.sex;
          me.teamId = jf.teamId;
        }
        renderAll();
        showToast(
          `Đăng ký thành công giải "${curEv.name}"`,
          `Đã xếp vào ${getTeamName(jf.teamId)} (${jf.sex === 'F' ? 'Bảng Nữ' : 'Bảng Nam'}) & kích hoạt Backfill Strava.`
        );
      }, 650);
      return;
    }
    if (e.target.id === 'block-user-form') {
      e.preventDefault();
      const form = e.target;
      const uid = Number(form.getAttribute('data-target-uid'));
      const internal = form.elements.reasonInternal.value.trim();
      const errEl = document.getElementById('blk-error');
      if (internal.length < 10) {
        if (errEl) errEl.classList.remove('hidden');
        return;
      }
      const u = ATHLETES.find(x => x.id === uid);
      if (u) {
        u.blocked = true;
        u.blockScope = form.elements.scope.value;
        u.blockReasonCode = form.elements.reasonCode.value;
        u.blockPublicReason = form.elements.reasonPublic.value.trim() || 'Tài khoản bị loại khỏi xếp hạng do vi phạm thể lệ giải.';
        u.blockInternalReason = internal;
        logDecision('block_user', u.name, internal, { publicReason: u.blockPublicReason });
      }
      closeModal();
      renderAll();
      showToast(`Đã chặn ${u ? u.name : 'VĐV'}`, 'Đã trừ km khỏi đội, lưu audit_logs và phát snapshot BXH mới.');
    }

    if (e.target.id === 'appeal-form') {
      e.preventDefault();
      const msg = document.getElementById('appeal-msg').value.trim();
      const err = document.getElementById('appeal-err');
      if (msg.length < 15) {
        if (err) err.classList.remove('hidden');
        return;
      }
      STATE.myAppealStatus = 'open';
      STATE.myAppealMessage = msg;
      closeModal();
      renderAll();
      showToast('Đã gửi kháng nghị thành công', 'BTC sẽ xem xét bởi một Admin độc lập.');
    }

    if (e.target.id === 'change-team-form') {
      e.preventDefault();
      const sel = document.getElementById('select-my-team').value;
      STATE.myTeamId = sel;
      const me = ATHLETES.find(a => a.isMe);
      if (me) me.teamId = sel;
      closeModal();
      renderAll();
      showToast('Đã cập nhật đội thi đấu', `Bạn hiện thuộc ${getTeamName(sel)}.`);
    }

    if (e.target.id === 'decision-form') {
      e.preventDefault();
      const reason = e.target.elements.reason.value.trim();
      const min = (pendingDecision && pendingDecision.minLen) || 10;
      if (reason.length < min) {
        document.getElementById('decision-error').classList.remove('hidden');
        return;
      }
      const cfg = pendingDecision;
      pendingDecision = null;
      closeModal();
      if (cfg) cfg.onConfirm(reason);
      renderAll();
      return;
    }

    if (e.target.id === 'block-event-form') {
      e.preventDefault();
      const reason = e.target.elements.reason.value.trim();
      if (reason.length < 10) {
        document.getElementById('be-error').classList.remove('hidden');
        return;
      }
      const ev = EVENTS.find(x => x.slug === e.target.getAttribute('data-slug'));
      if (ev) {
        ev.statusBeforeBlock = ev.status;
        ev.status = 'blocked';
        ev.statusText = STATUS_META.blocked.text;
        ev.blockedReason = reason;
        logDecision('block_event', ev.code, reason, { eventSlug: ev.slug });
        closeModal();
        renderAll();
        showToast('Đã khoá sự kiện', `${ev.code} bị ẩn khỏi trang công khai, ngừng nhận webhook.`);
      }
      return;
    }

    if (e.target.id === 'event-form') {
      e.preventDefault();
      saveEventForm(e.target);
    }

    if (e.target.id === 'explain-act-form') {
      e.preventDefault();
      closeModal();
      showToast('Đã gửi giải trình cho BTC', 'Hoạt động đã được đính kèm ghi chú trong hàng chờ duyệt của Admin.');
    }
  });

  document.addEventListener('keydown', e => {
    if ((e.key === 'Enter' || e.key === ' ') && e.target.classList && e.target.classList.contains('act-log-row')) {
      e.preventDefault();
      e.target.click();
      return;
    }
    if (e.key === 'Escape') closeModal();
  });

  // Boot
  document.addEventListener('DOMContentLoaded', renderAll);
})();

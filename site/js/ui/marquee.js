// Original setup emblems. Keep motion in the stylesheet so reduced motion works on both devices.
import { html } from "./lib.js";

const pictures = {
  "rapid-fire": () => html`<svg class="setup-art" aria-hidden="true" focusable="false" viewBox="0 0 160 128">
    <ellipse class="card1-gl" cx="80" cy="64" rx="68" ry="44" fill="#ff942e" opacity=".18"/>
    <ellipse cx="80" cy="64" rx="46" ry="30" fill="#ffc145" opacity=".12"/>
    <g transform="rotate(-4 80 64)">
    <g class="card1-k" stroke-width="3.6">
    <path d="M50 28L58 17h44l8 11z" fill="#ff7b29"/>
    <path d="M54 100l6 10h40l6-10z" fill="#d94a2b"/>
    <rect x="11" y="51" width="10" height="26" rx="4" fill="#ff5a36"/>
    <rect x="139" y="51" width="10" height="26" rx="4" fill="#ff5a36"/>
    <rect x="18" y="28" width="124" height="72" rx="14" fill="#ff7b29" stroke-width="4"/>
    <rect x="32" y="42" width="96" height="44" rx="7" fill="#140f2b" stroke-width="3.4"/>
    </g>
    <line x1="58" y1="21" x2="102" y2="21" stroke="#ffe58a" stroke-width="2.4" stroke-linecap="round"/>
    <rect x="21" y="31" width="118" height="66" rx="11" fill="none" stroke="#ffd873" stroke-width="1.8" opacity=".65"/>
    <rect x="34.5" y="44.5" width="91" height="39" rx="5" fill="none" stroke="#3d2d70" stroke-width="1.6"/>
    <path d="M42 53h22m34 0h20M40 64h14m52 0h14M42 75h20m34 0h22" fill="none" stroke="#2c2254" stroke-width="3.2" stroke-linecap="round"/>
    <g fill="#2b1230">
    <circle cx="30" cy="35" r="4.6"/><circle cx="63" cy="35" r="4.6"/><circle cx="97" cy="35" r="4.6"/><circle cx="130" cy="35" r="4.6"/>
    <circle cx="135" cy="55" r="4.6"/><circle cx="135" cy="73" r="4.6"/>
    <circle cx="130" cy="93" r="4.6"/><circle cx="97" cy="93" r="4.6"/><circle cx="63" cy="93" r="4.6"/><circle cx="30" cy="93" r="4.6"/>
    <circle cx="25" cy="73" r="4.6"/><circle cx="25" cy="55" r="4.6"/>
    </g>
    <g class="card1-b1"><circle cx="30" cy="35" r="3.4"/><circle cx="130" cy="35" r="3.4"/><circle cx="130" cy="93" r="3.4"/><circle cx="30" cy="93" r="3.4"/></g>
    <g class="card1-b2"><circle cx="63" cy="35" r="3.4"/><circle cx="135" cy="55" r="3.4"/><circle cx="97" cy="93" r="3.4"/><circle cx="25" cy="73" r="3.4"/></g>
    <g class="card1-b3"><circle cx="97" cy="35" r="3.4"/><circle cx="135" cy="73" r="3.4"/><circle cx="63" cy="93" r="3.4"/><circle cx="25" cy="55" r="3.4"/></g>
    </g>
    <g class="card1-bt">
    <path d="M96 12L50 68h26L63 116l47-60H84z" fill="none" stroke="#ffc145" stroke-width="11" stroke-linejoin="round" opacity=".24"/>
    <path class="card1-k" d="M96 12L50 68h26L63 116l47-60H84z" fill="#ffc145" stroke-width="4.2"/>
    <polygon points="94,16 54,66 77,66 80,58" fill="#fff5a8"/>
    <polygon points="106,58 67,111 80,67 93,60" fill="#ff7d26" opacity=".78"/>
    <path d="M89 24L60 63h14" fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" opacity=".88"/>
    <path class="card1-tr" pathLength="100" d="M96 12L50 68h26L63 116l47-60H84z" fill="none" stroke="#fff8cc" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>
    </g>
    <path class="card1-k card1-p1" d="M24 12q1.6 6.4 8 8-6.4 1.6-8 8-1.6-6.4-8-8 6.4-1.6 8-8z" fill="#7cefff" stroke-width="1.8"/>
    <path class="card1-k card1-p2" d="M138 100q1.6 6.4 8 8-6.4 1.6-8 8-1.6-6.4-8-8 6.4-1.6 8-8z" fill="#ffe266" stroke-width="1.8"/>
    <circle cx="142" cy="24" r="2.8" fill="#ff84b8"/>
    <circle cx="18" cy="104" r="2.6" fill="#ffd966"/>
    </svg>`,
  "bluff": () => html`<svg class="setup-art" aria-hidden="true" focusable="false" viewBox="0 0 160 128">
    <ellipse cx="62" cy="50" rx="46" ry="30" fill="#c762ff" opacity=".14"/>
    <ellipse cx="98" cy="78" rx="46" ry="30" fill="#46f2d4" opacity=".13"/>
    <g class="card2-o card2-fn">
    <path class="card2-k card2-b" d="M43 40h74q5 0 5 5v12a7 7 0 0 0 0 14v12q0 5-5 5H43q-5 0-5-5V71a7 7 0 0 0 0-14V45q0-5 5-5z" fill="#2d1f54"/>
    <path class="card2-f" d="M47 46h66v36H47z" stroke="#8563c7" stroke-width="1.6" opacity=".6"/>
    </g>
    <g class="card2-o card2-tb">
    <path class="card2-k card2-b" d="M43 40h74q5 0 5 5v12a7 7 0 0 0 0 14v12q0 5-5 5H43q-5 0-5-5V71a7 7 0 0 0 0-14V45q0-5 5-5z" fill="#ff4d9e"/>
    <path d="M40 66h80v17q0 3-3 3H43q-3 0-3-3z" fill="#8c3dff" opacity=".88"/>
    <path class="card2-f" d="M46 44h68" stroke="#ffc2e4" stroke-width="2" opacity=".85"/>
    <path class="card2-f" d="M46 46h68v36H46z" stroke="#ffe4f5" stroke-width="1.5" opacity=".75"/>
    <path class="card2-pf" d="M99 45v38"/>
    <path d="M106 54l4 4-4 4-4-4z" fill="#ffd959"/>
    <path d="M106 66l4 4-4 4-4-4z" fill="#52f5e6"/>
    <circle class="card2-k" cx="63" cy="64" r="14.5" fill="#1c1138" stroke-width="2.6"/>
    <path d="M63 53L53 64l10 11z" fill="#ffd959"/>
    <path d="M63 53l10 11-10 11z" fill="#52f5e6"/>
    <path class="card2-k card2-f" d="M63 53l10 11-10 11-10-11zm0 1v20" stroke-width="2"/>
    <circle cx="60" cy="61" r="1.6" fill="#fff"/>
    </g>
    <g class="card2-o card2-tt">
    <path class="card2-k card2-b" d="M43 40h74q5 0 5 5v12a7 7 0 0 0 0 14v12q0 5-5 5H43q-5 0-5-5V71a7 7 0 0 0 0-14V45q0-5 5-5z" fill="#ffc145"/>
    <path d="M40 66h80v17q0 3-3 3H43q-3 0-3-3z" fill="#ea8d20" opacity=".82"/>
    <path class="card2-f" d="M46 44h68" stroke="#fff6c7" stroke-width="2.2" opacity=".9"/>
    <path class="card2-f" d="M46 46h68v36H46z" stroke="#4a2808" stroke-width="1.5" opacity=".45"/>
    <path class="card2-pf" d="M99 45v38"/>
    <path class="card2-f" d="M104 56h6m-6 8h6m-6 8h4" stroke="#1a5c4a" stroke-width="2.6"/>
    <circle class="card2-k" cx="71" cy="64" r="14.5" fill="#2ee8b5" stroke-width="2.8"/>
    <path class="card2-f" d="M62 56a10 10 0 0 1 11-4" stroke="#c8fff0" stroke-width="2" opacity=".85"/>
    <path class="card2-k card2-f" d="M63.5 64.5l5 5 10.5-11" stroke-width="5"/>
    <path class="card2-f" d="M63.5 64.5l5 5 10.5-11" stroke="#fffef2" stroke-width="2.6"/>
    </g>
    <path class="card2-f card2-a" pathLength="100" d="M48 18c20-10 50-10 70 2" stroke="#ffd86b" stroke-width="2.6"/>
    <path class="card2-f card2-a card2-a2" pathLength="100" d="M112 112c-20 9-50 9-70-2" stroke="#ff74bc" stroke-width="2.6"/>
    <g class="card2-o card2-sp">
    <path class="card2-k" d="M137 24q1.5 5.5 7 7-5.5 1.5-7 7-1.5-5.5-7-7 5.5-1.5 7-7z" fill="#52f5e6" stroke-width="1.6"/>
    <path class="card2-k" d="M23 91q1.4 5.2 6.6 6.6-5.2 1.4-6.6 6.6-1.4-5.2-6.6-6.6 5.2-1.4 6.6-6.6z" fill="#ffe166" stroke-width="1.6"/>
    <circle cx="24" cy="22" r="2.5" fill="#ff73ba"/>
    <circle cx="140" cy="96" r="2.5" fill="#c788ff"/>
    </g>
    </svg>`,
  "music-year": () => html`<svg class="setup-art" aria-hidden="true" focusable="false" viewBox="0 0 160 128">
    <ellipse cx="80" cy="54" rx="64" ry="38" fill="#3bf2e6" opacity=".12"/>
    <ellipse cx="80" cy="108" rx="56" ry="14" fill="#ff5ca8" opacity=".12"/>
    <g class="card3-wv card3-n">
    <path d="M16 39q-6 11 0 22" stroke="#45f5e6" stroke-width="3"/>
    <path d="M10 44q-4 6 0 12" stroke="#ffc145" stroke-width="2.4"/>
    <path d="M144 39q6 11 0 22" stroke="#ff66b2" stroke-width="3"/>
    <path d="M150 44q4 6 0 12" stroke="#c178ff" stroke-width="2.4"/>
    </g>
    <g class="card3-dk">
    <rect class="card3-k" x="24" y="16" width="112" height="68" rx="9" fill="#231d4a" stroke-width="3.8"/>
    <path class="card3-n" d="M33 20.5h94" stroke="#64f7eb" stroke-width="2" opacity=".68"/>
    <path class="card3-n" d="M31 23h.1M129 23h.1M31 77h.1M129 77h.1" stroke="#6b63a8" stroke-width="4"/>
    <rect class="card3-k" x="33" y="24" width="94" height="43" rx="4" fill="#181336" stroke-width="2.8"/>
    <path d="M34.5 25.5h91v8h-91z" fill="#fff2bf"/>
    <path d="M34.5 32.5h91v6.5h-91z" fill="#ffc145"/>
    <path d="M34.5 38.5h91v5h-91z" fill="#ff5ca8"/>
    <rect class="card3-k" x="40" y="37" width="80" height="26" rx="13" fill="#100c24" stroke-width="3"/>
    <rect x="42" y="39" width="76" height="22" rx="11" fill="none" stroke="#4ef2e6" stroke-width="1.2" opacity=".45"/>
    <rect x="65" y="45" width="30" height="10" rx="2" fill="#2d2357"/>
    <path class="card3-n" d="M68 48h24m-24 4h24" stroke="#6c5ea8" stroke-width="1.5"/>
    <g class="card3-rl" stroke-width="2">
    <circle class="card3-k" cx="55" cy="50" r="11" fill="#3a2f6e"/>
    <circle cx="55" cy="50" r="8.6" fill="none" stroke="#5ef7ea" stroke-width="1.2" opacity=".6"/>
    <circle class="card3-k" cx="55" cy="50" r="6" fill="#ffe474" stroke-width="1.8"/>
    <path class="card3-k" d="M55 44.8v2.6m4.5 5.2l-2.3-1.3m-6.7 1.3l2.3-1.3"/>
    <circle cx="55" cy="50" r="2.3" fill="#150f29"/>
    </g>
    <g class="card3-rr" stroke-width="2">
    <circle class="card3-k" cx="105" cy="50" r="9.6" fill="#3a2f6e"/>
    <circle cx="105" cy="50" r="7.5" fill="none" stroke="#ff74bc" stroke-width="1.2" opacity=".68"/>
    <circle class="card3-k" cx="105" cy="50" r="6" fill="#70f7ec" stroke-width="1.8"/>
    <path class="card3-k" d="M105 55.2v-2.6m-4.5-5.2l2.3 1.3m6.7-1.3l-2.3 1.3"/>
    <circle cx="105" cy="50" r="2.3" fill="#150f29"/>
    </g>
    <path class="card3-k" d="M43 84l6-13h62l6 13z" fill="#1a153a" stroke-width="3.2"/>
    <path class="card3-n" d="M57 77.5h.1M103 77.5h.1" stroke="#0d0a1e" stroke-width="5.4"/>
    <rect x="70" y="75.5" width="6" height="4" rx="1.2" fill="#ffc145"/>
    <rect x="84" y="75.5" width="6" height="4" rx="1.2" fill="#5ef7ea"/>
    </g>
    <path class="card3-n" d="M25 117h110" stroke="#4a5f8c" stroke-width="2.6"/>
    <g class="card3-k" stroke-width="2.4">
    <rect class="card3-e card3-e1" x="30" y="102" width="10" height="14" rx="3.5" fill="#42f5e6"/>
    <rect class="card3-e card3-e2" x="45" y="94" width="10" height="22" rx="3.5" fill="#5ef2a8"/>
    <rect class="card3-e card3-e3" x="60" y="99" width="10" height="17" rx="3.5" fill="#ffc145"/>
    <rect class="card3-e card3-e4" x="75" y="91" width="10" height="25" rx="3.5" fill="#ff8a3d"/>
    <rect class="card3-e card3-e5" x="90" y="97" width="10" height="19" rx="3.5" fill="#ff5ca8"/>
    <rect class="card3-e card3-e6" x="105" y="93" width="10" height="23" rx="3.5" fill="#c178ff"/>
    <rect class="card3-e card3-e7" x="120" y="103" width="10" height="13" rx="3.5" fill="#42f5e6"/>
    </g>
    </svg>`,
  "draw": () => html`<svg class="setup-art" aria-hidden="true" focusable="false" viewBox="0 0 160 128">
    <ellipse cx="70" cy="78" rx="58" ry="34" fill="#3cf2e6" opacity=".13"/>
    <ellipse cx="116" cy="58" rx="34" ry="26" fill="#ffc145" opacity=".12"/>
    <g fill="none" stroke-linecap="round" stroke-linejoin="round">
    <path class="card4-ln" pathLength="100" d="M16 106C24 72 54 58 64 78C72 94 46 102 44 82C42 60 72 48 88 74C98 90 104 98 114 82" stroke="#36ebff" stroke-width="13" opacity=".2"/>
    <path class="card4-ln" pathLength="100" d="M16 106C24 72 54 58 64 78C72 94 46 102 44 82C42 60 72 48 88 74C98 90 104 98 114 82" stroke="#150f29" stroke-width="10.2"/>
    <path class="card4-ln" pathLength="100" d="M16 106C24 72 54 58 64 78C72 94 46 102 44 82C42 60 72 48 88 74C98 90 104 98 114 82" stroke="#45f7e4" stroke-width="5.4"/>
    <path class="card4-ln" pathLength="100" d="M16 106C24 72 54 58 64 78C72 94 46 102 44 82C42 60 72 48 88 74C98 90 104 98 114 82" stroke="#ebffff" stroke-width="1.8" opacity=".88"/>
    </g>
    <path class="card4-k card4-s1" d="M38 42q1.5 6.5 8 8-6.5 1.5-8 8-1.5-6.5-8-8 6.5-1.5 8-8z" fill="#ffe160" stroke-width="1.6"/>
    <path class="card4-k card4-s2" d="M78 27q1.4 5.6 7 7-5.6 1.4-7 7-1.4-5.6-7-7 5.6-1.4 7-7z" fill="#ff73ba" stroke-width="1.6"/>
    <g class="card4-s3">
    <circle class="card4-k" cx="128" cy="94" r="3.4" fill="#52f7e8" stroke-width="1.6"/>
    <circle cx="137" cy="86" r="2.2" fill="#ffe160"/>
    </g>
    <g class="card4-pn">
    <g transform="translate(114 82) rotate(-50)">
    <g class="card4-k" stroke-width="3.2">
    <path d="M44 -8.5h6q5 0 5 8.5t-5 8.5h-6z" fill="#ff629d"/>
    <rect x="36" y="-9.2" width="9" height="18.4" rx="2" fill="#8cecf7"/>
    <rect x="16" y="-8.8" width="21" height="17.6" rx="1.5" fill="#ffc145"/>
    <path d="M16 -8.8q2.5 4.4 0 8.8t0 8.8L0 0z" fill="#f7d3a0"/>
    <path d="M7.5 -4.1L0 0l7.5 4.1q1.7-4.1 0-8.2z" fill="#3df2e6" stroke-width="2.6"/>
    </g>
    <line x1="47" y1="-4.5" x2="51.5" y2="-4.5" stroke="#ffcce2" stroke-width="2" stroke-linecap="round"/>
    <path d="M39.5 -6.5v13m3-13v13" stroke="#150f29" stroke-width="1.5" opacity=".55"/>
    <rect x="17.5" y="-6.8" width="18" height="4.4" fill="#fff19c"/>
    <rect x="17.5" y="2.8" width="18" height="4.2" fill="#e0741c" opacity=".85"/>
    <circle cx="3.2" cy="-.8" r="1.3" fill="#eaffff"/>
    </g>
    </g>
    <circle cx="24" cy="64" r="2.4" fill="#c788ff"/>
    </svg>`,
  "open-book": () => html`<svg class="setup-art" aria-hidden="true" focusable="false" viewBox="0 0 160 128">
    <ellipse class="card5-gl" cx="80" cy="54" rx="62" ry="42" fill="#63dcff" opacity=".16"/>
    <ellipse cx="80" cy="40" rx="36" ry="26" fill="#ffc145" opacity=".12"/>
    <path class="card5-k" d="M77 108l-3 13 6-4.5 6 4.5-3-13z" fill="#ff5da2" stroke-width="2.6"/>
    <g class="card5-k" stroke-width="3.6">
    <path d="M15 76l61 8v26l-61-8q-4-1-4-5V80q0-4 4-4z" fill="#f2a22e"/>
    <path d="M145 76l-61 8v26l61-8q4-1 4-5V80q0-4-4-4z" fill="#df881e"/>
    <path d="M74 84h12v27q-6 5-12 0z" fill="#2b2052"/>
    </g>
    <line x1="76.5" y1="98" x2="83.5" y2="98" stroke="#ffc145" stroke-width="2.4" stroke-linecap="round"/>
    <g class="card5-k" stroke-width="3.2">
    <path d="M18 71q30-8 60 6v27q-30-12-60-6z" fill="#e6c896"/>
    <path d="M142 71q-30-8-60 6v27q30-12 60-6z" fill="#d9b780"/>
    <path d="M21 63q28-11 58 6v30q-30-14-58-7z" fill="#fff6e2"/>
    <path d="M139 63q-28-11-58 6v30q30-14 58-7z" fill="#ffebc4"/>
    </g>
    <path d="M31 71q17-5 35 2M31 79q17-5 33 2M31 87q15-4 27 1M94 73q18-7 35-2M96 81q16-7 33-2M102 88q12-5 27-1" fill="none" stroke="#d4a05e" stroke-width="2.6" stroke-linecap="round"/>
    <line class="card5-k" x1="80" y1="68" x2="80" y2="101" stroke-width="3"/>
    <g class="card5-lf">
    <path class="card5-k" d="M80 69q28-18 55-8v30q-27-9-55 8z" fill="#fffaf0" stroke-width="3.2"/>
    <path d="M93 72q17-6 32-2M93 80q17-6 32-2" fill="none" stroke="#f0b65b" stroke-width="2.2" stroke-linecap="round" opacity=".8"/>
    </g>
    <g class="card5-ht">
    <circle cx="60" cy="33" r="18" fill="#ff5da2" opacity=".24"/>
    <path class="card5-k" d="M60 46c-14-8-16-21-9-25.5 5-3 9 2 9 5 0-3 4-8 9-5 7 4.5 5 17.5-9 25.5z" fill="#ff559d" stroke-width="3.2"/>
    <path d="M50 26.5q2.5-4 6.5-3" fill="none" stroke="#ffd8eb" stroke-width="2.4" stroke-linecap="round"/>
    </g>
    <g class="card5-st">
    <circle cx="100" cy="30" r="18" fill="#ffc145" opacity=".24"/>
    <polygon class="card5-k" points="100,15 104,24.5 114.3,25.4 106.5,32.1 108.8,42.1 100,36.8 91.2,42.1 93.5,32.1 85.7,25.4 96,24.5" fill="#ffc145" stroke-width="3.2"/>
    <polygon points="100,18.5 102.5,25.5 96.2,29 90.5,26.8 97,25.5" fill="#fff6b8" opacity=".9"/>
    </g>
    <g class="card5-sp">
    <path class="card5-k" d="M31 32q1.5 5.5 7 7-5.5 1.5-7 7-1.5-5.5-7-7 5.5-1.5 7-7z" fill="#7ce6ff" stroke-width="1.6"/>
    <path class="card5-k" d="M132 34q1.4 4.8 6.2 6.2-4.8 1.4-6.2 6.2-1.4-4.8-6.2-6.2 4.8-1.4 6.2-6.2z" fill="#ffe266" stroke-width="1.6"/>
    <circle cx="80" cy="14" r="2.6" fill="#fff4b8"/>
    </g>
    </svg>`,
};

export function marquee(id) {
  return pictures[id]();
}

// Inline lobby illustrations. All motion comes from the reduced-motion aware setup stylesheet.
// The review panel uses its own gradient IDs because the picker can be hidden on the same page.
import { html } from "./lib.js";

const ART = {
  "games/draw": (prefix) => html`
    <svg class="setup-art" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 200" aria-hidden="true" focusable="false">
      <defs>
        <radialGradient id="${prefix}sk-aura" cx=".5" cy=".54" r=".52">
          <stop offset="0" stop-color="#3cf2e6" stop-opacity=".28"/>
          <stop offset=".6" stop-color="#9e4dff" stop-opacity=".12"/>
          <stop offset="1" stop-color="#0b0f17" stop-opacity="0"/>
        </radialGradient>
        <radialGradient id="${prefix}sk-oct" cx=".36" cy=".28" r=".72">
          <stop offset="0" stop-color="#ffc2f0"/>
          <stop offset=".45" stop-color="#d45eff"/>
          <stop offset="1" stop-color="#6b1fc2"/>
        </radialGradient>
        <linearGradient id="${prefix}sk-paint" x1="0" y1="1" x2="1" y2="0">
          <stop offset="0" stop-color="#22d4ff"/>
          <stop offset=".5" stop-color="#45f7df"/>
          <stop offset="1" stop-color="#a6ffbe"/>
        </linearGradient>
        <linearGradient id="${prefix}sk-bar" x1=".5" y1="0" x2=".5" y2="1">
          <stop offset="0" stop-color="#fff07a"/>
          <stop offset=".48" stop-color="#ffc626"/>
          <stop offset="1" stop-color="#e36d0e"/>
        </linearGradient>
        <linearGradient id="${prefix}sk-wood" x1=".4" y1="0" x2=".6" y2="1">
          <stop offset="0" stop-color="#ffe7c2"/>
          <stop offset=".55" stop-color="#f2ba83"/>
          <stop offset="1" stop-color="#c97d42"/>
        </linearGradient>
        <linearGradient id="${prefix}sk-fer" x1=".5" y1="0" x2=".5" y2="1">
          <stop offset="0" stop-color="#effeff"/>
          <stop offset=".48" stop-color="#8be6f2"/>
          <stop offset="1" stop-color="#3e8da8"/>
        </linearGradient>
        <linearGradient id="${prefix}sk-ers" x1=".4" y1="0" x2=".6" y2="1">
          <stop offset="0" stop-color="#ffb8d9"/>
          <stop offset=".52" stop-color="#ff5da2"/>
          <stop offset="1" stop-color="#cf266f"/>
        </linearGradient>
        <linearGradient id="${prefix}sk-tip" x1="0" y1=".5" x2="1" y2=".5">
          <stop offset="0" stop-color="#58fff0"/>
          <stop offset=".58" stop-color="#17c7c4"/>
          <stop offset="1" stop-color="#271447"/>
        </linearGradient>
      </defs>
      <circle cx="118" cy="108" r="88" fill="url(#${prefix}sk-aura)"/>
      <ellipse cx="102" cy="177" rx="74" ry="11" fill="#070512" opacity=".52"/>
      <g fill="none" stroke-linecap="round" stroke-linejoin="round">
        <path class="sk-draw" pathLength="100" d="M27 170C14 143 18 85 52 65C82 47 118 59 124 88C128 107 110 120 118 132C121 136 125 133 127 128" stroke="#180e31" stroke-width="12"/>
        <path class="sk-draw" pathLength="100" d="M27 170C14 143 18 85 52 65C82 47 118 59 124 88C128 107 110 120 118 132C121 136 125 133 127 128" stroke="url(#${prefix}sk-paint)" stroke-width="6.8"/>
        <path class="sk-draw" pathLength="100" d="M27 170C14 143 18 85 52 65C82 47 118 59 124 88C128 107 110 120 118 132C121 136 125 133 127 128" stroke="#eaffff" stroke-width="2" opacity=".82"/>
      </g>
      <g class="sk-crit-m">
        <g stroke="#180e31" stroke-width="4.4" stroke-linejoin="round" stroke-linecap="round">
          <path d="M47 137C29 139 22 152 30 161C38 168 51 160 54 148Z" fill="url(#${prefix}sk-oct)"/>
          <path d="M97 136C112 138 122 148 116 157C110 164 98 158 94 147Z" fill="url(#${prefix}sk-oct)"/>
          <path d="M56 144C49 159 54 174 66 173C74 172 75 160 73 149Z" fill="url(#${prefix}sk-oct)"/>
          <path d="M77 145C80 161 91 174 102 169C109 165 103 153 95 144Z" fill="url(#${prefix}sk-oct)"/>
          <path d="M75 82C98 82 110 99 109 120C108 140 93 151 74 151C55 151 41 139 41 119C41 98 53 82 75 82Z" fill="url(#${prefix}sk-oct)"/>
        </g>
        <path d="M52 98Q61 88 74 89" fill="none" stroke="#ffe6fa" stroke-width="4" stroke-linecap="round" opacity=".9"/>
        <circle cx="81" cy="90" r="2.1" fill="#ffe6fa"/>
        <g fill="#6affed" stroke="#180e31" stroke-width="1.8">
          <circle cx="35" cy="155" r="2.8"/>
          <circle cx="64" cy="166" r="2.9"/>
          <circle cx="96" cy="163" r="2.9"/>
          <circle cx="111" cy="152" r="2.6"/>
        </g>
        <ellipse cx="52" cy="129" rx="6.2" ry="3.8" fill="#ff4d94" opacity=".55"/>
        <ellipse cx="97" cy="125" rx="6.2" ry="3.8" fill="#ff4d94" opacity=".55"/>
        <g stroke="#180e31" stroke-linecap="round">
          <path d="M55 101Q62 95 69 98" fill="none" stroke-width="3.2"/>
          <path d="M81 98Q88 94 94 98" fill="none" stroke-width="3.2"/>
          <circle cx="64" cy="116" r="10.2" fill="#fff" stroke-width="3.6"/>
          <circle cx="87" cy="113" r="8.4" fill="#fff" stroke-width="3.6"/>
        </g>
        <circle cx="68.2" cy="115" r="4.4" fill="#180e31"/>
        <circle cx="90.2" cy="112" r="3.7" fill="#180e31"/>
        <circle cx="66.5" cy="112.5" r="2" fill="#fff"/>
        <circle cx="88.8" cy="109.8" r="1.7" fill="#fff"/>
        <ellipse cx="78" cy="132" rx="4.5" ry="6" fill="#3a0a2e" stroke="#180e31" stroke-width="3"/>
        <ellipse cx="78" cy="135" rx="2.7" ry="2" fill="#ff6699"/>
      </g>
      <g class="sk-pen-m">
        <g transform="translate(174 86) rotate(-42)">
          <g stroke="#180e31" stroke-width="4.4" stroke-linejoin="round" stroke-linecap="round">
            <path d="M35 -17H51C60 -17 63 -10 63 0C63 10 60 17 51 17H35Z" fill="url(#${prefix}sk-ers)"/>
            <rect x="20" y="-18.5" width="17.5" height="37" rx="4" fill="url(#${prefix}sk-fer)"/>
            <path d="M-28 -17Q-3 -21 22 -18V18Q-3 21 -28 17Z" fill="url(#${prefix}sk-bar)"/>
            <path d="M-28 -17Q-23 -11 -27 -5Q-22 0 -27 6Q-23 11 -28 17L-64 0Z" fill="url(#${prefix}sk-wood)"/>
            <path d="M-47 -8.5L-64 0L-47 8.5Q-43 0 -47 -8.5Z" fill="url(#${prefix}sk-tip)"/>
          </g>
          <path d="M-26 -14Q-3 -17 19 -15V-7Q-3 -9 -26 -7Z" fill="#fff49c" opacity=".75"/>
          <path d="M-26 9Q-3 11 19 9V15Q-3 17 -26 14Z" fill="#c9500a" opacity=".45"/>
          <path d="M40 -12H52" stroke="#ffe3f0" stroke-width="2.8" stroke-linecap="round" opacity=".9"/>
          <path d="M26 -15V15M32 -15V15" stroke="#180e31" stroke-width="2.2" stroke-linecap="round" opacity=".65"/>
          <path d="M23 -13H35" stroke="#fff" stroke-width="2.4" stroke-linecap="round" opacity=".85"/>
          <circle cx="-58" cy="-1.2" r="2.2" fill="#e8ffff"/>
          <g stroke="#180e31" stroke-linecap="round" stroke-linejoin="round">
            <ellipse cx="-10" cy="-4.5" rx="5.3" ry="6.2" fill="#fff" stroke-width="3"/>
            <ellipse cx="4.5" cy="-5.2" rx="5.6" ry="6.5" fill="#fff" stroke-width="3"/>
            <path d="M-16 -10L-4 -12" fill="none" stroke-width="3.2"/>
            <path d="M-1 -14Q5 -18 11 -13" fill="none" stroke-width="3.2"/>
            <path d="M-14 5Q-3 14 10 5Q3 14 -14 5Z" fill="#3c0b2e" stroke-width="2.8"/>
          </g>
          <circle cx="-12.2" cy="-4" r="2.6" fill="#180e31"/>
          <circle cx="2.1" cy="-4.7" r="2.8" fill="#180e31"/>
          <circle cx="-13.1" cy="-5.8" r="1.2" fill="#fff"/>
          <circle cx="1.1" cy="-6.4" r="1.3" fill="#fff"/>
          <path d="M-10 6.5Q-2 9.5 6 6.5" fill="none" stroke="#fff" stroke-width="2.1" stroke-linecap="round"/>
        </g>
      </g>
      <g class="sk-sp">
        <circle cx="121" cy="146" r="3.4" fill="#4af7e0" stroke="#180e31" stroke-width="2"/>
        <circle cx="136" cy="142" r="2.5" fill="#4af7e0" stroke="#180e31" stroke-width="1.8"/>
        <path d="M144 26Q146 33 153 35Q146 37 144 44Q142 37 135 35Q142 33 144 26Z" fill="#ffe159" stroke="#180e31" stroke-width="2.2" stroke-linejoin="round"/>
        <path d="M210 112Q211.5 117 216.5 118.5Q211.5 120 210 125Q208.5 120 203.5 118.5Q208.5 117 210 112Z" fill="#63fff0" stroke="#180e31" stroke-width="2" stroke-linejoin="round"/>
        <circle cx="42" cy="40" r="3" fill="#ff7dc0"/>
      </g>
    </svg>`,
  "games/music": (prefix) => html`
    <svg class="setup-art" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 200" aria-hidden="true" focusable="false">
      <defs>
        <radialGradient id="${prefix}jb-aura" cx=".5" cy=".48" r=".52">
          <stop offset="0" stop-color="#3cf2e6" stop-opacity=".34"/>
          <stop offset=".54" stop-color="#a855f7" stop-opacity=".18"/>
          <stop offset="1" stop-color="#0b0f17" stop-opacity="0"/>
        </radialGradient>
        <linearGradient id="${prefix}jb-arch" x1=".1" y1="0" x2=".9" y2="1">
          <stop offset="0" stop-color="#ffea78"/>
          <stop offset=".45" stop-color="#ffa930"/>
          <stop offset="1" stop-color="#eb4672"/>
        </linearGradient>
        <linearGradient id="${prefix}jb-body" x1=".5" y1="0" x2=".5" y2="1">
          <stop offset="0" stop-color="#292454"/>
          <stop offset="1" stop-color="#14122e"/>
        </linearGradient>
        <linearGradient id="${prefix}jb-n1" x1=".5" y1="0" x2=".5" y2="1">
          <stop offset="0" stop-color="#8cfff6"/>
          <stop offset=".55" stop-color="#22e0dc"/>
          <stop offset="1" stop-color="#0a8cb5"/>
        </linearGradient>
        <linearGradient id="${prefix}jb-n2" x1=".5" y1="0" x2=".5" y2="1">
          <stop offset="0" stop-color="#ffb0dc"/>
          <stop offset=".55" stop-color="#ff4599"/>
          <stop offset="1" stop-color="#9e1fc9"/>
        </linearGradient>
        <radialGradient id="${prefix}jb-disc" cx=".4" cy=".34" r=".68">
          <stop offset="0" stop-color="#3b3678"/>
          <stop offset=".55" stop-color="#19163d"/>
          <stop offset="1" stop-color="#0d0b24"/>
        </radialGradient>
        <linearGradient id="${prefix}jb-lbl" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stop-color="#ff6996"/>
          <stop offset="1" stop-color="#ffa83d"/>
        </linearGradient>
        <linearGradient id="${prefix}jb-scr" x1=".5" y1="0" x2=".5" y2="1">
          <stop offset="0" stop-color="#0d0a24"/>
          <stop offset="1" stop-color="#1c1642"/>
        </linearGradient>
        <clipPath id="${prefix}jb-clip">
          <circle cx="120" cy="79" r="36"/>
        </clipPath>
      </defs>
      <g class="jb-glow-m">
        <circle cx="120" cy="96" r="88" fill="url(#${prefix}jb-aura)"/>
        <ellipse cx="120" cy="184" rx="76" ry="11" fill="#32f0e0" opacity=".2"/>
      </g>
      <ellipse cx="120" cy="182" rx="64" ry="7" fill="#070512" opacity=".6"/>
      <g stroke="#180e31" stroke-linejoin="round" stroke-linecap="round">
        <rect x="57" y="167" width="24" height="13" rx="5" fill="#ffb830" stroke-width="4.2"/>
        <rect x="159" y="167" width="24" height="13" rx="5" fill="#ffb830" stroke-width="4.2"/>
        <path d="M50 172L43 96C41 42 75 16 120 16C165 16 199 42 197 96L190 172Z" fill="url(#${prefix}jb-arch)" stroke-width="4.8"/>
        <path d="M64 168L60 96C60 52 84 32 120 32C156 32 180 52 180 96L176 168Z" fill="url(#${prefix}jb-body)" stroke-width="4.2"/>
      </g>
      <path d="M54 78C58 38 84 23 120 23C141 23 159 29 170 42" fill="none" stroke="#fff7d4" stroke-width="3.4" stroke-linecap="round" opacity=".84"/>
      <g fill="none" stroke-linecap="round">
        <path d="M51 98L56 163" stroke="#180e31" stroke-width="13"/>
        <path d="M51 98L56 163" stroke="url(#${prefix}jb-n1)" stroke-width="7.4"/>
        <path d="M50 105L52 126" stroke="#eaffff" stroke-width="2.2" opacity=".9"/>
        <path d="M189 98L184 163" stroke="#180e31" stroke-width="13"/>
        <path d="M189 98L184 163" stroke="url(#${prefix}jb-n2)" stroke-width="7.4"/>
        <path d="M187 105L185 126" stroke="#ffe8f5" stroke-width="2.2" opacity=".9"/>
      </g>
      <circle cx="120" cy="79" r="42" fill="#0e122b" stroke="#5af7e8" stroke-width="2.6"/>
      <g class="jb-spin">
        <circle cx="120" cy="79" r="37.5" fill="url(#${prefix}jb-disc)" stroke="#180e31" stroke-width="3.6"/>
        <g clip-path="url(#${prefix}jb-clip)">
          <path d="M120 79L82 47L112 37Z" fill="#5cf7ff" opacity=".34"/>
          <path d="M120 79L158 111L128 121Z" fill="#d978ff" opacity=".36"/>
          <path d="M120 79L154 50L162 67Z" fill="#ffe169" opacity=".2"/>
        </g>
        <circle cx="120" cy="79" r="30.5" fill="none" stroke="#96ecff" stroke-width="1.3" opacity=".3"/>
        <circle cx="120" cy="79" r="23.5" fill="none" stroke="#d8a8ff" stroke-width="1.3" opacity=".3"/>
        <circle cx="120" cy="79" r="13.5" fill="url(#${prefix}jb-lbl)" stroke="#180e31" stroke-width="2.8"/>
        <circle cx="120" cy="79" r="7.5" fill="#ffe570"/>
        <circle cx="120" cy="79" r="2.8" fill="#180e31"/>
      </g>
      <path d="M88 64A34 34 0 0 1 116 44" fill="none" stroke="#fff" stroke-width="2.6" stroke-linecap="round" opacity=".52"/>
      <g stroke="#180e31" stroke-linecap="round" stroke-linejoin="round">
        <path d="M162 60Q161 84 146 95" fill="none" stroke-width="7.4"/>
        <path d="M162 60Q161 84 146 95" fill="none" stroke="#d4fcff" stroke-width="3.2"/>
        <circle cx="162" cy="60" r="7.4" fill="#63f2ff" stroke-width="3.2"/>
        <circle cx="160.5" cy="58" r="2.1" fill="#fff" stroke="none"/>
        <rect x="139" y="90" width="11" height="8" rx="2.5" transform="rotate(-32 144 94)" fill="#ffc940" stroke-width="2.6"/>
      </g>
      <rect x="65" y="120" width="110" height="8.5" rx="4" fill="#ffd24a" stroke="#180e31" stroke-width="2.8"/>
      <g stroke="#180e31" stroke-width="1.4">
        <rect x="78" y="121.8" width="10" height="5" rx="2" fill="#ff5ea8"/>
        <rect x="94" y="121.8" width="10" height="5" rx="2" fill="#42f5e6"/>
        <rect x="115" y="121.8" width="10" height="5" rx="2" fill="#fff5a8"/>
        <rect x="136" y="121.8" width="10" height="5" rx="2" fill="#5ef2a8"/>
        <rect x="152" y="121.8" width="10" height="5" rx="2" fill="#c178ff"/>
      </g>
      <rect x="68" y="131" width="104" height="35" rx="7" fill="url(#${prefix}jb-scr)" stroke="#180e31" stroke-width="3.6"/>
      <path d="M74 141H166M74 151H166" stroke="#425587" stroke-width="1.2" opacity=".4"/>
      <g stroke="#180e31" stroke-width="2">
        <rect class="jb-b jb-b1" x="76" y="149" width="9" height="13" rx="3.5" fill="#3bf2e6"/>
        <rect class="jb-b jb-b2" x="89" y="140" width="9" height="22" rx="3.5" fill="#5ef2a8"/>
        <rect class="jb-b jb-b3" x="102" y="145" width="9" height="17" rx="3.5" fill="#ffe054"/>
        <rect class="jb-b jb-b4" x="115.5" y="137" width="9" height="25" rx="3.5" fill="#ff8f3a"/>
        <rect class="jb-b jb-b5" x="129" y="142" width="9" height="20" rx="3.5" fill="#ff5da8"/>
        <rect class="jb-b jb-b6" x="142" y="139" width="9" height="23" rx="3.5" fill="#c178ff"/>
        <rect class="jb-b jb-b7" x="155" y="148" width="9" height="14" rx="3.5" fill="#3bf2e6"/>
      </g>
      <g class="jb-sp">
        <path d="M31 74Q22 88 31 102M22 81Q16 88 22 95" fill="none" stroke="#5af7e8" stroke-width="3.2" stroke-linecap="round"/>
        <path d="M209 74Q218 88 209 102M218 81Q224 88 218 95" fill="none" stroke="#ff73b4" stroke-width="3.2" stroke-linecap="round"/>
        <path d="M44 30Q46 37 53 39Q46 41 44 48Q42 41 35 39Q42 37 44 30Z" fill="#ffe159" stroke="#180e31" stroke-width="2.2" stroke-linejoin="round"/>
        <path d="M198 30Q199.8 36 205.8 37.8Q199.8 39.6 198 45.6Q196.2 39.6 190.2 37.8Q196.2 36 198 30Z" fill="#63fff0" stroke="#180e31" stroke-width="2" stroke-linejoin="round"/>
      </g>
    </svg>`,
  "games/open-book": (prefix) => html`
    <svg class="setup-art" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 200" aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id="${prefix}ht-beam" x1=".5" y1="0" x2=".5" y2="1">
          <stop offset="0" stop-color="#ffe785" stop-opacity=".44"/>
          <stop offset=".58" stop-color="#ffc145" stop-opacity=".16"/>
          <stop offset="1" stop-color="#ffc145" stop-opacity="0"/>
        </linearGradient>
        <radialGradient id="${prefix}ht-floor" cx=".5" cy=".5" r=".5">
          <stop offset="0" stop-color="#ffd561" stop-opacity=".42"/>
          <stop offset=".68" stop-color="#ff9933" stop-opacity=".14"/>
          <stop offset="1" stop-color="#0b0f17" stop-opacity="0"/>
        </radialGradient>
        <linearGradient id="${prefix}ht-cone" x1=".15" y1=".1" x2=".88" y2=".95">
          <stop offset="0" stop-color="#bc7aff"/>
          <stop offset=".48" stop-color="#7630ec"/>
          <stop offset="1" stop-color="#360f85"/>
        </linearGradient>
        <linearGradient id="${prefix}ht-rim" x1=".5" y1="0" x2=".5" y2="1">
          <stop offset="0" stop-color="#fff49e"/>
          <stop offset=".5" stop-color="#ffc736"/>
          <stop offset="1" stop-color="#e37212"/>
        </linearGradient>
        <radialGradient id="${prefix}ht-pom" cx=".38" cy=".34" r=".66">
          <stop offset="0" stop-color="#ffcee6"/>
          <stop offset=".5" stop-color="#ff5ba6"/>
          <stop offset="1" stop-color="#c91e6e"/>
        </radialGradient>
        <linearGradient id="${prefix}ht-c1" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stop-color="#75fff4"/>
          <stop offset="1" stop-color="#11aec9"/>
        </linearGradient>
        <linearGradient id="${prefix}ht-c2" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stop-color="#ff99cc"/>
          <stop offset="1" stop-color="#e63082"/>
        </linearGradient>
        <linearGradient id="${prefix}ht-c3" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stop-color="#8affc7"/>
          <stop offset="1" stop-color="#19b882"/>
        </linearGradient>
        <linearGradient id="${prefix}ht-c4" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stop-color="#ffea78"/>
          <stop offset="1" stop-color="#f78e1e"/>
        </linearGradient>
        <clipPath id="${prefix}ht-clip">
          <path d="M-54 34Q-42 -14 -4 -66Q2 -72 8 -66Q42 -14 54 34Q0 18 -54 34Z"/>
        </clipPath>
      </defs>
      <g class="ht-spot">
        <polygon points="94,0 146,0 226,184 14,184" fill="url(#${prefix}ht-beam)"/>
        <polygon points="107,0 133,0 186,180 54,180" fill="#fff3b5" opacity=".13"/>
      </g>
      <ellipse cx="120" cy="177" rx="88" ry="15" fill="url(#${prefix}ht-floor)"/>
      <ellipse cx="120" cy="176" rx="64" ry="8" fill="#090718" opacity=".55"/>
      <g class="ht-hat-m">
        <g transform="translate(118 90) rotate(-7)">
          <ellipse cx="0" cy="30" rx="53" ry="14" fill="#1b0d38" stroke="#180e31" stroke-width="4.4"/>
        </g>
      </g>
      <g class="ht-cm ht-cm1">
        <g transform="translate(71 143) rotate(-24)">
          <rect x="-29" y="-21" width="58" height="42" rx="7" fill="url(#${prefix}ht-c1)" stroke="#180e31" stroke-width="4"/>
          <rect x="-22" y="-14" width="44" height="28" rx="4" fill="#eefeff" stroke="#180e31" stroke-width="2"/>
          <path d="M-15 -4H8M-15 4H14" stroke="#12687d" stroke-width="3.2" stroke-linecap="round"/>
        </g>
      </g>
      <g class="ht-cm ht-cm2">
        <g transform="translate(169 141) rotate(22)">
          <rect x="-29" y="-21" width="58" height="42" rx="7" fill="url(#${prefix}ht-c2)" stroke="#180e31" stroke-width="4"/>
          <rect x="-22" y="-14" width="44" height="28" rx="4" fill="#fff0f7" stroke="#180e31" stroke-width="2"/>
          <path d="M-13 -4H12M-13 4H6" stroke="#9e1c5a" stroke-width="3.2" stroke-linecap="round"/>
        </g>
      </g>
      <g class="ht-cm ht-cm3">
        <g transform="translate(100 151) rotate(-9)">
          <rect x="-32" y="-22" width="64" height="44" rx="7" fill="url(#${prefix}ht-c3)" stroke="#180e31" stroke-width="4.2"/>
          <rect x="-25" y="-15" width="50" height="30" rx="4.5" fill="#f0fff7" stroke="#180e31" stroke-width="2.1"/>
          <path d="M-17 -5H12M-17 3H17M-17 10H4" stroke="#127556" stroke-width="3" stroke-linecap="round"/>
        </g>
      </g>
      <g class="ht-cm ht-cm4">
        <g transform="translate(136 155) rotate(7)">
          <rect x="-34" y="-23" width="68" height="46" rx="8" fill="url(#${prefix}ht-c4)" stroke="#180e31" stroke-width="4.4"/>
          <rect x="-27" y="-16" width="54" height="32" rx="5" fill="#fff8e8" stroke="#180e31" stroke-width="2.2"/>
          <circle cx="-13.5" cy="0" r="9.5" fill="#7c38f0" stroke="#180e31" stroke-width="2.4"/>
          <path d="M-16.5 -2.5C-16.5 -5.2 -11 -5.2 -11 -2.2C-11 -.2 -13.5 .3 -13.5 2.4" fill="none" stroke="#fff7d6" stroke-width="2.5" stroke-linecap="round"/>
          <circle cx="-13.5" cy="5.7" r="1.4" fill="#fff7d6"/>
          <path d="M1 -6H20M1 1H17M1 8H12" stroke="#2c1752" stroke-width="3.2" stroke-linecap="round"/>
        </g>
      </g>
      <g class="ht-hat-m">
        <g transform="translate(118 90) rotate(-7)">
          <path d="M-54 34Q-42 -14 -4 -66Q2 -72 8 -66Q42 -14 54 34Q0 18 -54 34Z" fill="url(#${prefix}ht-cone)"/>
          <g clip-path="url(#${prefix}ht-clip)">
            <path d="M-66 -4L38 -52L46 -34L-62 16Z" fill="#35f2e4"/>
            <path d="M-64 26L56 -30L64 -12L-58 44Z" fill="#ff5ca3"/>
            <path d="M-12 38L66 2L72 18L-2 52Z" fill="#35f2e4"/>
            <path d="M-47 28Q-35 -16 -1 -63" fill="none" stroke="#fff0aa" stroke-width="5.5" stroke-linecap="round" opacity=".76"/>
            <path d="M46 28Q36 -14 7 -61" fill="none" stroke="#1f084d" stroke-width="8" stroke-linecap="round" opacity=".35"/>
          </g>
          <path d="M-54 34Q-42 -14 -4 -66Q2 -72 8 -66Q42 -14 54 34Q0 18 -54 34Z" fill="none" stroke="#180e31" stroke-width="4.6" stroke-linejoin="round"/>
          <g fill="url(#${prefix}ht-rim)" stroke="#180e31" stroke-width="3.8" stroke-linejoin="round">
            <circle cx="-46" cy="32" r="9.5"/>
            <circle cx="-28" cy="27" r="10"/>
            <circle cx="-9" cy="24" r="10.2"/>
            <circle cx="10" cy="24" r="10.2"/>
            <circle cx="29" cy="27" r="10"/>
            <circle cx="47" cy="32" r="9.5"/>
          </g>
          <g fill="#fff8d6" opacity=".88">
            <circle cx="-48" cy="28.5" r="2.2"/>
            <circle cx="-30" cy="23.5" r="2.3"/>
            <circle cx="-11" cy="20.5" r="2.3"/>
            <circle cx="8" cy="20.5" r="2.3"/>
            <circle cx="27" cy="23.5" r="2.3"/>
          </g>
          <path d="M2 -82C7 -82 9 -76 14 -77C19 -78 21 -71 16 -67C20 -63 16 -56 10 -58C7 -53 -3 -53 -6 -58C-12 -56 -16 -63 -12 -67C-17 -71 -15 -78 -10 -77C-5 -76 -3 -82 2 -82Z" fill="url(#${prefix}ht-pom)" stroke="#180e31" stroke-width="4" stroke-linejoin="round"/>
          <circle cx="-3" cy="-72" r="3" fill="#fff0f7"/>
          <circle cx="5" cy="-65" r="1.8" fill="#ffe169"/>
        </g>
      </g>
      <g class="ht-sp">
        <path d="M40 50Q42 57 49 59Q42 61 40 68Q38 61 31 59Q38 57 40 50Z" fill="#ffe159" stroke="#180e31" stroke-width="2.2" stroke-linejoin="round"/>
        <path d="M198 44Q199.8 50 205.8 51.8Q199.8 53.6 198 59.6Q196.2 53.6 190.2 51.8Q196.2 50 198 44Z" fill="#63fff0" stroke="#180e31" stroke-width="2" stroke-linejoin="round"/>
        <polygon points="56,94 61,99 56,104 51,99" fill="#ff73b4" stroke="#180e31" stroke-width="1.8"/>
        <polygon points="184,88 189,93 184,98 179,93" fill="#ffd94a" stroke="#180e31" stroke-width="1.8"/>
      </g>
    </svg>`,
  "games/step": (prefix) => html`
    <svg class="setup-art" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 84 44" aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id="${prefix}wp-lamp" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stop-color="#ffe97a"/>
          <stop offset=".55" stop-color="#ffb830"/>
          <stop offset="1" stop-color="#e36d12"/>
        </linearGradient>
        <linearGradient id="${prefix}wp-beam" x1="0" y1=".5" x2="1" y2=".5">
          <stop offset="0" stop-color="#ffe57f" stop-opacity=".42"/>
          <stop offset="1" stop-color="#3bf2e6" stop-opacity="0"/>
        </linearGradient>
        <linearGradient id="${prefix}wp-rib" x1="0" y1="1" x2="1" y2="0">
          <stop offset="0" stop-color="#3bf2e6"/>
          <stop offset=".55" stop-color="#ffc845"/>
          <stop offset="1" stop-color="#ff66aa"/>
        </linearGradient>
      </defs>
      <polygon points="24,18 78,4 78,38 24,29" fill="url(#${prefix}wp-beam)"/>
      <path class="wp-rib" pathLength="100" d="M25 25C39 33 48 11 67 16" fill="none" stroke="#180e31" stroke-width="6.5" stroke-linecap="round"/>
      <path class="wp-rib" pathLength="100" d="M25 25C39 33 48 11 67 16" fill="none" stroke="url(#${prefix}wp-rib)" stroke-width="3.4" stroke-linecap="round"/>
      <g stroke="#180e31" stroke-width="2.6" stroke-linejoin="round" stroke-linecap="round">
        <path d="M9 36H22" stroke-width="3"/>
        <path d="M15 35V28" stroke-width="2.8"/>
        <path d="M7 18L24 12L28 28L11 31Z" fill="url(#${prefix}wp-lamp)"/>
        <ellipse cx="26" cy="20" rx="3.4" ry="8" transform="rotate(-14 26 20)" fill="#fff7cc"/>
      </g>
      <path d="M11 19L21 16" fill="none" stroke="#fff9d8" stroke-width="1.7" stroke-linecap="round" opacity=".9"/>
      <g class="wp-star">
        <path d="M68 7Q70 14 77 16Q70 18 68 25Q66 18 59 16Q66 14 68 7Z" fill="#ffe15c" stroke="#180e31" stroke-width="2.3" stroke-linejoin="round"/>
        <circle cx="67.5" cy="15.5" r="2" fill="#fff"/>
      </g>
      <circle cx="44" cy="24" r="2.6" fill="#54f5e8" stroke="#180e31" stroke-width="1.6"/>
      <circle cx="56" cy="31" r="2.2" fill="#ff73b4" stroke="#180e31" stroke-width="1.5"/>
    </svg>`,
};

export function gameArt(file, review = false) {
  return ART[file](review ? "review-" : "pick-");
}

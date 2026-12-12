"use client";

// CC Robo's face (the user, 12/12/2026: "cute kind of robo … extraordinary"): a
// small teal-and-white robot drawn here — rounded head, a glowing antenna, big
// friendly eyes, rosy cheeks. It blinks and floats; talks while speaking; waves and
// bounces when happy; dots while thinking; a grey antenna when muted; a sleepy face
// when the day couldn't load. Every movement waits for prefers-reduced-motion.

import { useEffect, useId, useState } from "react";

export type RoboMood = "idle" | "talking" | "happy" | "celebrate" | "thinking" | "muted" | "down";

const TEAL = "#0f766e";
const GREY = "#94a3b8";
const EYE = "#99f6e4";
const CHEEK = "#fb7185";

// The movements (one copy per face; every class is prefixed ccra-).
const CSS = `
  .ccra { overflow: visible; display: block; }
  .ccra-shadow, .ccra-eyes, .ccra-talk, .ccra-glow, .ccra-spark, .ccra-heart, .ccra-dot { transform-box: fill-box; transform-origin: center; }
  .ccra-wave { transform-origin: 65px 77px; }
  .ccra-wave-l { transform-origin: 35px 77px; }
  .ccra-dot { opacity: .35; }
  @media (prefers-reduced-motion: no-preference) {
    .ccra-body { animation: ccra-float 3.4s ease-in-out infinite; }
    .ccra-shadow { animation: ccra-shadow 3.4s ease-in-out infinite; }
    .ccra-happy .ccra-body { animation: ccra-hop .9s ease-in-out infinite; }
    .ccra-celebrate .ccra-body { animation: ccra-hop .6s ease-in-out infinite; }
    .ccra-happy .ccra-shadow, .ccra-celebrate .ccra-shadow { animation: none; }
    .ccra-down .ccra-body, .ccra-down .ccra-shadow { animation: none; }
    .ccra-eyes { animation: ccra-blink 4.6s infinite; }
    .ccra-talk { animation: ccra-talk .36s ease-in-out infinite alternate; }
    .ccra-glow { animation: ccra-glow 2.2s ease-in-out infinite; }
    .ccra-talking .ccra-glow { animation-duration: .9s; }
    .ccra-wave { animation: ccra-wave 1.1s ease-in-out infinite; }
    .ccra-wave-l { animation: ccra-wave-l 1.1s ease-in-out infinite; }
    .ccra-celebrate .ccra-heart { animation: ccra-beat .6s ease-in-out infinite; }
    .ccra-spark { animation: ccra-twinkle 1.4s ease-in-out infinite; }
    .ccra-dot { animation: ccra-dot 1.2s ease-in-out infinite; }
    .ccra-squish { animation: ccra-squish .32s ease-out; transform-origin: 50% 100%; }
    .ccra-still, .ccra-still * { animation: none !important; }
  }
  @keyframes ccra-float { 0%, 100% { transform: translateY(0); } 50% { transform: translateY(-2.5px); } }
  @keyframes ccra-shadow { 0%, 100% { transform: scaleX(1); opacity: .14; } 50% { transform: scaleX(.86); opacity: .09; } }
  @keyframes ccra-hop { 0%, 100% { transform: translateY(0); } 40% { transform: translateY(-6px); } 60% { transform: translateY(-5px); } }
  @keyframes ccra-blink { 0%, 93%, 100% { transform: scaleY(1); } 95.5% { transform: scaleY(.1); } }
  @keyframes ccra-talk { from { transform: scaleY(.35); } to { transform: scaleY(1.05); } }
  @keyframes ccra-glow { 0%, 100% { opacity: .35; transform: scale(.85); } 50% { opacity: 1; transform: scale(1.1); } }
  @keyframes ccra-wave { 0%, 100% { transform: rotate(-10deg); } 50% { transform: rotate(16deg); } }
  @keyframes ccra-wave-l { 0%, 100% { transform: rotate(10deg); } 50% { transform: rotate(-16deg); } }
  @keyframes ccra-beat { 0%, 100% { transform: scale(1); } 50% { transform: scale(1.25); } }
  @keyframes ccra-twinkle { 0%, 100% { opacity: .15; transform: scale(.6) rotate(0deg); } 50% { opacity: 1; transform: scale(1.1) rotate(20deg); } }
  @keyframes ccra-dot { 0%, 100% { opacity: .25; } 50% { opacity: 1; } }
  @keyframes ccra-squish { 0% { transform: scale(1); } 35% { transform: scale(1.1, .86); } 70% { transform: scale(.95, 1.06); } 100% { transform: scale(1); } }

`;

export default function RoboAvatar({ mood, size = 40, onClick, label, wave, still, className }: {
  mood: RoboMood;
  size?: number;
  onClick?: () => void;
  /** Screen-reader name ("CC Robo" by default); "" = decorative. */
  label?: string;
  /** Waves a hand (greeting); happy and celebrate always wave. */
  wave?: boolean;
  /** No movement (the small faces beside older messages). */
  still?: boolean;
  className?: string;
}) {
  const uid = useId().replace(/:/g, "");
  const [squish, setSquish] = useState(0);
  useEffect(() => {
    if (!squish) return;
    const t = setTimeout(() => setSquish(0), 340);
    return () => clearTimeout(t);
  }, [squish]);

  const down = mood === "down";
  const off = down || mood === "muted";
  const joy = mood === "happy" || mood === "celebrate";
  const stroke = down ? GREY : TEAL;
  const eye = down ? "#cbd5e1" : EYE;
  const waving = !down && (joy || !!wave);

  const svg = (
    <svg viewBox="0 0 100 100" width={size} height={size} aria-hidden="true" focusable="false"
      className={["ccra", `ccra-${mood}`, still ? "ccra-still" : "", squish ? "ccra-squish" : ""].join(" ")}>
      <defs>
        <linearGradient id={`${uid}s`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={down ? "#64748b" : "#134e4a"} />
          <stop offset="1" stopColor={down ? "#475569" : TEAL} />
        </linearGradient>
        <radialGradient id={`${uid}g`}>
          <stop offset="0" stopColor="#5eead4" stopOpacity=".9" />
          <stop offset="1" stopColor="#5eead4" stopOpacity="0" />
        </radialGradient>
      </defs>

      <ellipse className="ccra-shadow" cx="50" cy="95.5" rx="19" ry="3" fill={TEAL} opacity=".14" />

      {mood === "celebrate" && (
        <g fill="#f5b800">
          {[[11, 22, 0], [90, 26, 0.35], [8, 64, 0.7], [93, 62, 0.2]].map(([x, y, d]) => (
            <path key={`${x}-${y}`} className="ccra-spark" style={{ animationDelay: `${d}s` }}
              d={`M${x} ${y - 5}l1.4 3.6 3.6 1.4-3.6 1.4L${x} ${y + 5}l-1.4-3.6-3.6-1.4 3.6-1.4z`} />
          ))}
        </g>
      )}

      <g className="ccra-body">
        {/* antenna */}
        <line x1="50" y1="21" x2="50" y2="11.5" stroke={stroke} strokeWidth="3" strokeLinecap="round" />
        {!off && <circle className="ccra-glow" cx="50" cy="8" r="8" fill={`url(#${uid}g)`} />}
        <circle cx="50" cy="8" r="4.2" fill={off ? "#cbd5e1" : "#5eead4"} stroke={stroke} strokeWidth="1.6" />

        {/* ears */}
        <rect x="11.5" y="38" width="8.5" height="18" rx="4.25" fill={down ? "#e2e8f0" : "#ccfbf1"} stroke={stroke} strokeWidth="2.5" />
        <rect x="80" y="38" width="8.5" height="18" rx="4.25" fill={down ? "#e2e8f0" : "#ccfbf1"} stroke={stroke} strokeWidth="2.5" />

        {/* arms: the left one goes up too when celebrating, the right one waves */}
        {mood === "celebrate" ? (
          <g className="ccra-wave-l">
            <path d="M35 77Q26 73 23 63" stroke={stroke} strokeWidth="4" fill="none" strokeLinecap="round" />
            <circle cx="22.5" cy="60.5" r="3.6" fill="#fff" stroke={stroke} strokeWidth="2.5" />
          </g>
        ) : (
          <g>
            <path d="M35 77Q27 79 25.5 85" stroke={stroke} strokeWidth="4" fill="none" strokeLinecap="round" />
            <circle cx="25.5" cy="87" r="3.6" fill="#fff" stroke={stroke} strokeWidth="2.5" />
          </g>
        )}
        {waving ? (
          <g className="ccra-wave">
            <path d="M65 77Q74 73 77 63" stroke={stroke} strokeWidth="4" fill="none" strokeLinecap="round" />
            <circle cx="77.5" cy="60.5" r="3.6" fill="#fff" stroke={stroke} strokeWidth="2.5" />
          </g>
        ) : (
          <g>
            <path d="M65 77Q73 79 74.5 85" stroke={stroke} strokeWidth="4" fill="none" strokeLinecap="round" />
            <circle cx="74.5" cy="87" r="3.6" fill="#fff" stroke={stroke} strokeWidth="2.5" />
          </g>
        )}

        {/* body + heart */}
        <rect x="34" y="69" width="32" height="21" rx="9.5" fill="#fff" stroke={stroke} strokeWidth="3" />
        <path className="ccra-heart" d="M50 85l-3.7-3.6a2.3 2.3 0 0 1 3.7-2.8 2.3 2.3 0 0 1 3.7 2.8z" fill={down ? "#cbd5e1" : CHEEK} />

        {/* head + face */}
        <rect x="18" y="20" width="64" height="52" rx="23" fill="#fff" stroke={stroke} strokeWidth="3" />
        <rect x="25.5" y="28.5" width="49" height="36" rx="15.5" fill={`url(#${uid}s)`} />
        <path d="M31.5 35.5q3.5-3.2 9-3.4" stroke="#fff" strokeOpacity=".28" strokeWidth="2" strokeLinecap="round" fill="none" />

        {/* eyes */}
        {joy ? (
          <g stroke={eye} strokeWidth="3.2" strokeLinecap="round" fill="none">
            <path d="M34.5 48.5Q40 41 45.5 48.5" />
            <path d="M54.5 48.5Q60 41 65.5 48.5" />
          </g>
        ) : down ? (
          <g stroke={eye} strokeWidth="2.8" strokeLinecap="round" fill="none">
            <path d="M35 46.5Q40 50 45 46.5" />
            <path d="M55 46.5Q60 50 65 46.5" />
          </g>
        ) : (
          <g className="ccra-eyes">
            <g transform={mood === "thinking" ? "translate(2.2 -2.4)" : undefined}>
              <ellipse cx="40" cy="46" rx="5" ry="6.2" fill={eye} />
              <ellipse cx="60" cy="46" rx="5" ry="6.2" fill={eye} />
              <circle cx="41.8" cy="43.4" r="1.7" fill="#fff" />
              <circle cx="61.8" cy="43.4" r="1.7" fill="#fff" />
            </g>
          </g>
        )}

        {/* cheeks */}
        {!down && (
          <g fill={CHEEK} opacity=".62">
            <ellipse cx="33.5" cy="55.5" rx="4.2" ry="2.5" />
            <ellipse cx="66.5" cy="55.5" rx="4.2" ry="2.5" />
          </g>
        )}

        {/* mouth */}
        {mood === "talking" ? (
          <ellipse className="ccra-talk" cx="50" cy="56.5" rx="4" ry="3" fill={eye} />
        ) : joy ? (
          <path d="M43.5 54Q50 63 56.5 54z" fill={eye} stroke={eye} strokeWidth="1.2" strokeLinejoin="round" />
        ) : mood === "thinking" ? (
          <path d="M46 57.5Q50 55.5 54 57.5" stroke={eye} strokeWidth="2.6" strokeLinecap="round" fill="none" />
        ) : down ? (
          <path d="M45.5 58h9" stroke={eye} strokeWidth="2.6" strokeLinecap="round" />
        ) : (
          <path d="M45 55.5Q50 59.8 55 55.5" stroke={eye} strokeWidth="2.6" strokeLinecap="round" fill="none" />
        )}
      </g>

      {mood === "thinking" && (
        <g fill={TEAL}>
          <circle className="ccra-dot" cx="77" cy="15" r="2.4" />
          <circle className="ccra-dot" cx="84.5" cy="11" r="2.8" style={{ animationDelay: ".2s" }} />
          <circle className="ccra-dot" cx="93" cy="6.5" r="3.2" style={{ animationDelay: ".4s" }} />
        </g>
      )}

      <style>{CSS}</style>
    </svg>
  );

  if (onClick) {
    return (
      <button type="button" onClick={() => { setSquish((n) => n + 1); onClick(); }} aria-label={label || "CC Robo"}
        className={`shrink-0 inline-flex rounded-full outline-none focus-visible:ring-2 focus-visible:ring-teal-700/50 focus-visible:ring-offset-2 ${className ?? ""}`}>
        {svg}
      </button>
    );
  }
  if (label === "") return <span aria-hidden="true" className={`shrink-0 inline-flex ${className ?? ""}`}>{svg}</span>;
  return <span role="img" aria-label={label ?? "CC Robo"} className={`shrink-0 inline-flex ${className ?? ""}`}>{svg}</span>;
}

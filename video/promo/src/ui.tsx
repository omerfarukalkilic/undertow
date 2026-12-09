import React from "react";
import { AbsoluteFill, Easing, interpolate, useCurrentFrame } from "remotion";
import { loadFont as loadDisplay } from "@remotion/google-fonts/BricolageGrotesque";
import { loadFont as loadMono } from "@remotion/google-fonts/JetBrainsMono";

export const display = loadDisplay("normal", {
  weights: ["500", "600", "700", "800"],
  subsets: ["latin"],
}).fontFamily;
export const mono = loadMono("normal", {
  weights: ["400", "500", "600"],
  subsets: ["latin"],
}).fontFamily;

export const C = {
  bg: "#050606",
  ink: "#f3f5ef",
  muted: "#8f9a96",
  accent: "#e6fa71",
  aqua: "#6fe3d6",
  critical: "#ff6b5e",
  high: "#ffa25e",
  medium: "#f2d45c",
  line: "rgba(255,255,255,.09)",
};

export const out = Easing.bezier(0.16, 1, 0.3, 1);
export const inOut = Easing.bezier(0.65, 0, 0.35, 1);

/** interpolate with clamping and an ease, the default for everything here */
export const k = (
  f: number,
  a: number,
  b: number,
  from: number | string = 0,
  to: number | string = 1,
  ease = out,
) =>
  interpolate(f, [a, b], [from as number, to as number], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: ease,
  });

/** Deep-water background: near black with slow light caustics and a faint grid. */
export const Bg: React.FC<{ tint?: number }> = ({ tint = 0 }) => {
  const f = useCurrentFrame();
  return (
    <AbsoluteFill style={{ background: C.bg, overflow: "hidden" }}>
      <AbsoluteFill
        style={{
          background: `radial-gradient(1100px 700px at ${30 + 10 * Math.sin(f / 90)}% ${110 - 20 * tint}%, rgba(111,227,214,${0.08 + 0.12 * tint}), transparent 70%),
            radial-gradient(900px 600px at ${80 + 6 * Math.cos(f / 70)}% -10%, rgba(230,250,113,.06), transparent 70%)`,
        }}
      />
      <AbsoluteFill
        style={{
          maskImage:
            "radial-gradient(ellipse at center, black 30%, transparent 75%)",
        }}
      >
        <svg width="100%" height="100%">
          <pattern
            id="grid"
            width="80"
            height="80"
            patternUnits="userSpaceOnUse"
          >
            <path
              d="M80 0H0V80"
              fill="none"
              stroke="rgba(255,255,255,.028)"
              strokeWidth={1}
            />
          </pattern>
          <rect width="100%" height="100%" fill="url(#grid)" />
        </svg>
      </AbsoluteFill>
    </AbsoluteFill>
  );
};

/** Film grain + vignette on top of everything. */
export const Finish: React.FC = () => {
  const f = useCurrentFrame();
  return (
    <AbsoluteFill style={{ pointerEvents: "none" }}>
      <AbsoluteFill
        style={{
          background:
            "radial-gradient(ellipse at center, transparent 55%, rgba(0,0,0,.55) 100%)",
        }}
      />
      <AbsoluteFill style={{ opacity: 0.07, mixBlendMode: "overlay" }}>
        <svg width="100%" height="100%">
          <filter id="grain">
            <feTurbulence
              type="fractalNoise"
              baseFrequency="0.9"
              numOctaves={2}
              seed={f % 8}
            />
          </filter>
          <rect width="100%" height="100%" filter="url(#grain)" />
        </svg>
      </AbsoluteFill>
    </AbsoluteFill>
  );
};

/** Words that rise in one by one. `hl` words are drawn in the accent colour. */
export const Words: React.FC<{
  text: string;
  at: number;
  size: number;
  color?: string;
  hl?: Record<string, string>;
  stagger?: number;
  weight?: number;
  style?: React.CSSProperties;
  exitAt?: number;
}> = ({
  text,
  at,
  size,
  color = C.ink,
  hl = {},
  stagger = 3,
  weight = 800,
  style,
  exitAt,
}) => {
  const f = useCurrentFrame();
  const words = text.split(" ");
  const exit =
    exitAt === undefined ? 0 : k(f, exitAt, exitAt + 12, 0, 1, inOut);
  return (
    <div
      style={{
        fontFamily: display,
        fontWeight: weight,
        fontSize: size,
        lineHeight: 1.02,
        letterSpacing: "-0.035em",
        color,
        ...style,
        opacity: 1 - exit,
        translate: `0 ${-30 * exit}px`,
      }}
    >
      {words.map((w, i) => {
        const s = at + i * stagger;
        const clean = w.replace(/[.,!?:;]$/, "");
        return (
          <span
            key={i}
            style={{
              display: "inline-block",
              overflow: "hidden",
              verticalAlign: "top",
              paddingBottom: "0.12em",
              marginBottom: "-0.12em",
            }}
          >
            <span
              style={{
                display: "inline-block",
                color: hl[clean] ?? undefined,
                translate: `0 ${k(f, s, s + 16, 110, 0)}%`,
                opacity: k(f, s, s + 8),
              }}
            >
              {w}
              {i < words.length - 1 ? " " : ""}
            </span>
          </span>
        );
      })}
    </div>
  );
};

export const Kicker: React.FC<{
  children: React.ReactNode;
  at: number;
  color?: string;
  style?: React.CSSProperties;
}> = ({ children, at, color = C.aqua, style }) => {
  const f = useCurrentFrame();
  return (
    <div
      style={{
        fontFamily: mono,
        fontSize: 24,
        fontWeight: 500,
        letterSpacing: ".14em",
        textTransform: "uppercase",
        color,
        opacity: k(f, at, at + 14),
        translate: `${k(f, at, at + 18, -16, 0)}px 0`,
        ...style,
      }}
    >
      {children}
    </div>
  );
};

export const LevelPill: React.FC<{
  level?: "CRITICAL" | "HIGH";
  size?: number;
}> = ({ level = "CRITICAL", size = 26 }) => {
  const col = level === "CRITICAL" ? C.critical : C.high;
  return (
    <span
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: size * 0.4,
        padding: `${size * 0.32}px ${size * 0.6}px`,
        borderRadius: size * 0.3,
        background: `${col}22`,
        border: `1px solid ${col}66`,
        color: col,
        fontFamily: mono,
        fontWeight: 600,
        fontSize: size,
        letterSpacing: ".06em",
      }}
    >
      <span
        style={{
          width: size * 0.45,
          height: size * 0.45,
          background: col,
          borderRadius: 3,
        }}
      />
      {level} RISK
    </span>
  );
};

/** A floating browser window around a clip or still, with depth. */
export const Browser: React.FC<{
  children: React.ReactNode;
  w: number;
  url?: string;
  style?: React.CSSProperties;
}> = ({ children, w, url = "undertowscan.vercel.app", style }) => {
  const h = (w * 9) / 16;
  return (
    <div
      style={{
        width: w,
        borderRadius: 18,
        overflow: "hidden",
        background: "#0b0d0d",
        border: "1px solid rgba(255,255,255,.12)",
        boxShadow:
          "0 60px 140px rgba(0,0,0,.75), 0 0 0 1px rgba(0,0,0,.6), 0 0 120px rgba(111,227,214,.10)",
        ...style,
      }}
    >
      <div
        style={{
          height: 44,
          display: "flex",
          alignItems: "center",
          gap: 9,
          padding: "0 18px",
          background: "#121515",
          borderBottom: "1px solid rgba(255,255,255,.07)",
        }}
      >
        {["#ff5f57", "#febc2e", "#28c840"].map((c) => (
          <span
            key={c}
            style={{
              width: 13,
              height: 13,
              borderRadius: 7,
              background: c,
              opacity: 0.85,
            }}
          />
        ))}
        <div
          style={{
            margin: "0 auto",
            padding: "6px 22px",
            borderRadius: 8,
            background: "rgba(255,255,255,.06)",
            color: C.muted,
            fontFamily: mono,
            fontSize: 16,
          }}
        >
          🔒 {url}
        </div>
        <span style={{ width: 57 }} />
      </div>
      <div
        style={{
          width: w,
          height: h,
          position: "relative",
          overflow: "hidden",
        }}
      >
        {children}
      </div>
    </div>
  );
};

/** Perspective stage: children tilt from (rx0, ry0) to (rx1, ry1) between frames a and b. */
export const Tilt: React.FC<{
  children: React.ReactNode;
  a: number;
  b: number;
  rx: [number, number];
  ry: [number, number];
  s?: [number, number];
  y?: [number, number];
  x?: [number, number];
}> = ({ children, a, b, rx, ry, s = [1, 1], y = [0, 0], x = [0, 0] }) => {
  const f = useCurrentFrame();
  return (
    <div style={{ perspective: 2200, perspectiveOrigin: "50% 40%" }}>
      <div
        style={{
          transformStyle: "preserve-3d",
          transform: `translate3d(${k(f, a, b, x[0], x[1], inOut)}px, ${k(f, a, b, y[0], y[1], inOut)}px, 0) rotateX(${k(f, a, b, rx[0], rx[1], inOut)}deg) rotateY(${k(f, a, b, ry[0], ry[1], inOut)}deg) scale(${k(f, a, b, s[0], s[1], inOut)})`,
        }}
      >
        {children}
      </div>
    </div>
  );
};

/** Scene fade in/out so cuts land softly. */
export const SceneFade: React.FC<{
  children: React.ReactNode;
  dur: number;
  inF?: number;
  outF?: number;
}> = ({ children, dur, inF = 10, outF = 10 }) => {
  const f = useCurrentFrame();
  const o = Math.min(
    inF > 0 ? k(f, 0, inF) : 1,
    outF > 0 ? 1 - k(f, dur - outF, dur) : 1,
  );
  return <AbsoluteFill style={{ opacity: o }}>{children}</AbsoluteFill>;
};

/**
 * Camera inside a browser frame: each shot zooms to `s` around (ox, oy) (percent of the page),
 * easing in over a→b, holding, and easing back out over c→d. Shots must not overlap.
 */
export type Shot = { a: number; b: number; c: number; d: number; s: number; ox: number; oy: number };
export const Cam: React.FC<{ shots: Shot[]; children: React.ReactNode }> = ({ shots, children }) => {
  const f = useCurrentFrame();
  const shot = shots.find((x) => f >= x.a && f <= x.d) ?? shots.filter((x) => x.d < f).pop() ?? shots[0];
  const amt = shot ? Math.min(k(f, shot.a, shot.b, 0, 1, inOut), 1 - k(f, shot.c, shot.d, 0, 1, inOut)) : 0;
  const s = shot ? 1 + (shot.s - 1) * amt : 1;
  // bring the focus point toward the centre as we zoom, never past the page edges
  const pan = (focus: number) => {
    const screen = focus + (50 - focus) * amt;
    return Math.min(0, Math.max(100 - 100 * s, screen - focus * s));
  };
  const tx = shot ? pan(shot.ox) : 0;
  const ty = shot ? pan(shot.oy) : 0;
  return (
    <div style={{ position: "absolute", inset: 0, transformOrigin: "0 0", transform: `translate(${tx}%, ${ty}%) scale(${s})` }}>
      {children}
    </div>
  );
};

/** A pulsing outline on part of the page, placed in page percent so it moves with the camera. */
export const Mark: React.FC<{ at: number; until: number; x: number; y: number; w: number; h: number; col?: string }> = ({ at, until, x, y, w, h, col = C.accent }) => {
  const f = useCurrentFrame();
  const o = Math.min(k(f, at, at + 8), 1 - k(f, until, until + 8));
  const pulse = 0.5 + 0.5 * Math.sin((f - at) / 5);
  return (
    <div
      style={{
        position: "absolute", left: `${x}%`, top: `${y}%`, width: `${w}%`, height: `${h}%`, borderRadius: 8,
        border: `2px solid ${col}`, boxShadow: `0 0 ${18 + 14 * pulse}px ${col}88, inset 0 0 24px ${col}33`, opacity: o,
      }}
    />
  );
};

/** Underwater wipe: a wave band sweeps up over a cut. Mount it 9 frames before the cut, 18 frames long. */
export const WaveWipe: React.FC = () => {
  const f = useCurrentFrame();
  const top = k(f, 0, 8, 1180, -120, inOut);
  const bot = k(f, 10, 18, 1180, -120, inOut);
  const pts = (y: number, ph: number) => {
    const out: string[] = [];
    for (let x = 0; x <= 1920; x += 40) out.push(`${x},${(y + 34 * Math.sin(x / 150 + ph + f / 3)).toFixed(1)}`);
    return out;
  };
  const edge = (y: number, ph: number) => "M" + pts(y, ph).join("L");
  const band = "M" + [...pts(top, 0), ...pts(bot, 2).reverse()].join("L") + "Z";
  return (
    <AbsoluteFill style={{ pointerEvents: "none" }}>
      <svg width={1920} height={1080}>
        <defs>
          <linearGradient id="wv" x1="0" x2="0" y1="0" y2="1">
            <stop offset="0" stopColor="#0d2a28" />
            <stop offset="1" stopColor="#050606" />
          </linearGradient>
        </defs>
        <path d={band} fill="url(#wv)" />
        <path d={edge(top, 0)} fill="none" stroke={C.aqua} strokeWidth={3} opacity={0.9} />
        <path d={edge(top + 26, 1)} fill="none" stroke={C.aqua} strokeWidth={1.5} opacity={0.35} />
      </svg>
    </AbsoluteFill>
  );
};

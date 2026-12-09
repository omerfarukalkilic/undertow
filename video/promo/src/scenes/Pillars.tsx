import React from "react";
import { AbsoluteFill, useCurrentFrame } from "remotion";
import { Bg, C, display, k, mono } from "../ui";

export const PILLARS_DUR = 203;

const ROWS = [
  {
    n: "01",
    head: "Code sets the level.",
    sub: "22 signals from CoinGecko and Solana, scored by rules, not by the model.",
    col: C.accent,
  },
  {
    n: "02",
    head: "AI explains what happened.",
    sub: "An agent reads the evidence and writes the story behind the chart.",
    col: C.aqua,
  },
  {
    n: "03",
    head: "A verifier checks every number.",
    sub: "Each figure must match its source record, or it is dropped.",
    col: C.critical,
  },
];

export const Pillars: React.FC = () => {
  const f = useCurrentFrame();
  return (
    <AbsoluteFill>
      <Bg tint={0.3} />
      <AbsoluteFill
        style={{ justifyContent: "center", padding: "0 170px", gap: 58 }}
      >
        {ROWS.map((r, i) => {
          const s = 8 + i * 46;
          const dim =
            i < 2
              ? 1 - 0.55 * k(f, 8 + (i + 1) * 46, 8 + (i + 1) * 46 + 20)
              : 1;
          return (
            <div
              key={r.n}
              style={{
                position: "relative",
                display: "flex",
                alignItems: "baseline",
                gap: 48,
                opacity: k(f, s, s + 14) * dim,
                translate: `${k(f, s, s + 26, 80, 0)}px 0`,
              }}
            >
              <div
                style={{
                  fontFamily: mono,
                  fontSize: 34,
                  color: r.col,
                  width: 70,
                }}
              >
                {r.n}
              </div>
              <div>
                <div
                  style={{
                    fontFamily: display,
                    fontWeight: 800,
                    fontSize: 104,
                    letterSpacing: "-0.04em",
                    color: C.ink,
                    lineHeight: 1,
                  }}
                >
                  {r.head.split(" ").map((w, j, a) =>
                    j === a.length - 1 ? (
                      <span key={j} style={{ color: r.col }}>
                        {w}
                      </span>
                    ) : (
                      <span key={j}>{w} </span>
                    ),
                  )}
                </div>
                <div
                  style={{
                    marginTop: 14,
                    fontFamily: mono,
                    fontSize: 28,
                    color: C.muted,
                    opacity: k(f, s + 12, s + 26),
                  }}
                >
                  {r.sub}
                </div>
              </div>
              {/* underline sweep */}
              <div
                style={{
                  position: "absolute",
                  left: 118,
                  bottom: -22,
                  height: 3,
                                    width: 900 * k(f, s + 6, s + 40),
                  background: `linear-gradient(90deg, ${r.col}, transparent)`,
                }}
              />
            </div>
          );
        })}
      </AbsoluteFill>
    </AbsoluteFill>
  );
};

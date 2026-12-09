import React from "react";
import { AbsoluteFill, staticFile, useCurrentFrame } from "remotion";
import { Video } from "@remotion/media";
import {
  Bg,
  Cam,
  Mark,
  Browser,
  C,
  display,
  inOut,
  k,
  Kicker,
  LevelPill,
  mono,
  Tilt,
  Words,
} from "../ui";

/** A floating callout chip that pops in at `at` and leaves at `until`. */
const Chip: React.FC<{
  at: number;
  until: number;
  x: number;
  y: number;
  children: React.ReactNode;
  col?: string;
}> = ({ at, until, x, y, children, col = C.accent }) => {
  const f = useCurrentFrame();
  const o = Math.min(k(f, at, at + 10), 1 - k(f, until, until + 10));
  return (
    <div
      style={{
        position: "absolute",
        left: x,
        top: y,
        opacity: o,
        scale: String(0.85 + 0.15 * k(f, at, at + 14)),
        padding: "18px 28px",
        borderRadius: 16,
        background: "rgba(8,11,11,.92)",
        border: `1px solid ${col}88`,
        boxShadow: `0 24px 60px rgba(0,0,0,.6), 0 0 40px ${col}22`,
        fontFamily: display,
        fontWeight: 700,
        fontSize: 38,
        color: C.ink,
        letterSpacing: "-0.02em",
        whiteSpace: "nowrap",
      }}
    >
      {children}
    </div>
  );
};

export const MARKETS_DUR = 315;
export const Markets: React.FC = () => {
  return (
    <AbsoluteFill>
      <Bg tint={0.2} />
      <Kicker at={0} style={{ position: "absolute", left: 110, top: 70 }}>
        01 · Markets
      </Kicker>
      <Words text="Every trending token, checked." at={4} size={70} style={{ position: "absolute", left: 108, top: 108 }} />
      <AbsoluteFill style={{ justifyContent: "center", alignItems: "center", top: 210, left: 40 }}>
        <Tilt a={0} b={MARKETS_DUR} rx={[12, 4]} ry={[-16, -6]} s={[0.98, 1.08]} x={[60, 0]}>
          <Browser w={1520} url="undertowscan.vercel.app/markets">
            <Cam
              shots={[
                { a: 40, b: 64, c: 112, d: 132, s: 1.7, ox: 88, oy: 50 },
                { a: 134, b: 152, c: 204, d: 226, s: 1.9, ox: 8, oy: 34 },
              ]}
            >
              <Video src={staticFile("markets.mp4")} trimBefore={47} muted style={{ width: "100%", height: "100%" }} />
              <Mark at={64} until={110} x={78.5} y={37} w={15} h={60} col={C.critical} />
              <Mark at={150} until={200} x={1.5} y={32} w={25} h={4.6} />
            </Cam>
          </Browser>
        </Tilt>
      </AbsoluteFill>
      <Chip at={50} until={128} x={1080} y={196}>
        Quick check on every row, <span style={{ color: C.accent }}>by code</span>
      </Chip>
      <Chip at={146} until={222} x={1180} y={196} col={C.critical}>
        Filter by risk level
      </Chip>
      <Chip at={240} until={MARKETS_DUR} x={1300} y={196} col={C.aqua}>
        Refreshed every minute
      </Chip>
    </AbsoluteFill>
  );
};

export const REPORT_DUR = 315;
export const Report: React.FC = () => {
  const f = useCurrentFrame();
  return (
    <AbsoluteFill>
      <Bg tint={0.2} />
      <Kicker at={0} style={{ position: "absolute", left: 110, top: 70 }}>
        02 · Full analysis
      </Kicker>
      <Words text="One click. The whole story." at={4} size={70} style={{ position: "absolute", left: 108, top: 108 }} />
      <AbsoluteFill style={{ justifyContent: "center", alignItems: "center", top: 210 }}>
        <Tilt a={0} b={REPORT_DUR} rx={[8, 3]} ry={[10, 4]} s={[0.98, 1.04]}>
          <Browser w={1520} url="undertowscan.vercel.app/token/4it4…j1Ru">
            <Cam
              shots={[
                { a: 8, b: 30, c: 74, d: 94, s: 1.5, ox: 22, oy: 12 },
                { a: 228, b: 248, c: 400, d: 420, s: 1.55, ox: 90, oy: 24 },
              ]}
            >
              <Video src={staticFile("report.mp4")} trimBefore={15} playbackRate={1.4} muted style={{ width: "100%", height: "100%" }} />
              <Mark at={30} until={72} x={33.6} y={9.2} w={7.8} h={4.8} col={C.critical} />
            </Cam>
          </Browser>
        </Tilt>
      </AbsoluteFill>
      <div style={{ position: "absolute", left: 1240, top: 300, opacity: Math.min(k(f, 32, 42), 1 - k(f, 84, 94)), scale: String(0.6 + 0.4 * k(f, 32, 50)) }}>
        <LevelPill size={44} />
        <div style={{ marginTop: 18, fontFamily: mono, fontSize: 28, color: C.muted }}>set by code · 21 of 22 checks ran</div>
      </div>
      <Chip at={130} until={212} x={1100} y={186}>
        Every event, pinned at its hour
      </Chip>
      <Chip at={234} until={REPORT_DUR} x={1000} y={186} col={C.critical}>
        Click a pin → see the evidence behind it
      </Chip>
    </AbsoluteFill>
  );
};

const ANSWER: { t: string; e: string[] }[] = [
  {
    t: "The Critical level is driven mainly by a new-pool pump-and-dump signal: the main pool's price rose 116.3% to a peak and then fell 71.0% within 4 hours.",
    e: ["E46", "E47"],
  },
  { t: "24h volume was 110.0x the main pool's liquidity.", e: ["E32"] },
  {
    t: "A developer-linked wallet sold $1.1K across 4 trades, about 3.8% of pool liquidity.",
    e: ["E48"],
  },
  {
    t: "Mint and freeze authority are both revoked, and 100% of liquidity is locked; these did not raise the level.",
    e: ["E23", "E40"],
  },
];
const Q = "Why is the risk level what it is?";

export const ASK_DUR = 292;
export const Ask: React.FC = () => {
  const f = useCurrentFrame();
  const typed = Q.slice(0, Math.floor(k(f, 14, 54, 0, Q.length, (x) => x)));
  const out = k(f, 220, 236, 0, 1, inOut);
  return (
    <AbsoluteFill>
      <Bg tint={0.4} />
      <Kicker at={0} style={{ position: "absolute", left: 110, top: 70 }}>
        03 · Ask the report
      </Kicker>
      <AbsoluteFill
        style={{
          padding: "150px 110px 0",
          opacity: 1 - out,
          translate: `0 ${-40 * out}px`,
        }}
      >
        <div
          style={{
            alignSelf: "flex-end",
            maxWidth: 1000,
            padding: "24px 34px",
            borderRadius: 22,
            background: "rgba(230,250,113,.1)",
            border: `1px solid ${C.accent}55`,
            fontFamily: display,
            fontWeight: 600,
            fontSize: 46,
            color: C.ink,
            opacity: k(f, 6, 14),
          }}
        >
          {typed}
          <span
            style={{
              opacity: f < 60 && Math.floor(f / 8) % 2 === 0 ? 1 : 0,
              color: C.accent,
            }}
          >
            ▍
          </span>
        </div>
        <div
          style={{
            marginTop: 40,
            display: "flex",
            flexDirection: "column",
            gap: 22,
            width: 1500,
          }}
        >
          {ANSWER.map((a, i) => {
            const s = 60 + i * 30;
            return (
              <div
                key={i}
                style={{
                  display: "flex",
                  gap: 22,
                  opacity: k(f, s, s + 12),
                  translate: `0 ${k(f, s, s + 18, 26, 0)}px`,
                }}
              >
                <div
                  style={{
                    width: 10,
                    borderRadius: 5,
                    background: i === 3 ? C.aqua : C.critical,
                    opacity: 0.8,
                  }}
                />
                <div
                  style={{
                    fontFamily: display,
                    fontWeight: 500,
                    fontSize: 36,
                    lineHeight: 1.3,
                    color: C.ink,
                  }}
                >
                  {a.t}{" "}
                  {a.e.map((id, j) => {
                    const g = k(f, s + 14 + j * 4, s + 30 + j * 4);
                    return (
                      <span
                        key={id}
                        style={{
                          display: "inline-block",
                          marginLeft: 8,
                          padding: "2px 10px",
                          borderRadius: 8,
                          fontFamily: mono,
                          fontSize: 26,
                          color: C.accent,
                          background: `rgba(230,250,113,${0.08 + 0.2 * (1 - g)})`,
                          boxShadow: `0 0 ${24 * (1 - g)}px ${C.accent}`,
                          opacity: g > 0 ? 1 : 0,
                        }}
                      >
                        {id}
                      </span>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
        <div
          style={{
            marginTop: 34,
            fontFamily: mono,
            fontSize: 26,
            color: C.muted,
            opacity: k(f, 186, 200),
          }}
        >
          Every number above was checked against its source record.
        </div>
      </AbsoluteFill>
      <AbsoluteFill
        style={{ justifyContent: "center", alignItems: "center", opacity: out }}
      >
        <Words
          text="No advice. Ever."
          at={232}
          size={150}
          hl={{ Ever: C.accent }}
          stagger={6}
        />
        <div
          style={{
            marginTop: 30,
            fontFamily: mono,
            fontSize: 28,
            color: C.muted,
            opacity: k(f, 254, 268),
          }}
        >
          No buy, sell or hold calls. No price predictions. Only what the data
          shows.
        </div>
      </AbsoluteFill>
    </AbsoluteFill>
  );
};

const REJECTED = [
  {
    claim: "Price rose 116.3% then fell 71.0% over 4 hours.",
    bad: ["116.3%", "71.0%"],
    reason: "Contains a number with no cited source",
  },
  {
    claim: "Developer-linked wallet sold about $1.1K in 4 trades.",
    bad: ["$1.1K"],
    reason: "Event date or size could not be verified",
  },
];

export const VERIFY_DUR = 248;
export const Verify: React.FC = () => {
  const f = useCurrentFrame();
  return (
    <AbsoluteFill>
      <Bg tint={0.15} />
      <Kicker
        at={0}
        color={C.critical}
        style={{ position: "absolute", left: 110, top: 70 }}
      >
        04 · The verifier
      </Kicker>
      <Words
        text="When the AI gets a number wrong, it is dropped. And shown."
        at={4}
        size={70}
        hl={{ dropped: C.critical, shown: C.aqua }}
        style={{ position: "absolute", left: 108, top: 108, width: 1600 }}
      />
      <AbsoluteFill style={{ top: 330, left: 110, gap: 40 }}>
        {REJECTED.map((r, i) => {
          const s = 28 + i * 45;
          const scan = k(f, s + 14, s + 44, 0, 1, (x) => x);
          const strike = k(f, s + 50, s + 64, 0, 1, inOut);
          const stamp = k(f, s + 62, s + 72);
          return (
            <div
              key={i}
              style={{
                position: "relative",
                width: 1700,
                padding: "34px 44px",
                borderRadius: 22,
                background: "rgba(255,107,94,.06)",
                border: `1px solid ${C.critical}44`,
                opacity: k(f, s, s + 12),
                translate: `${k(f, s, s + 20, -60, 0)}px 0`,
              }}
            >
              <div
                style={{
                  fontFamily: mono,
                  fontSize: 24,
                  letterSpacing: ".12em",
                  color: C.critical,
                  textTransform: "uppercase",
                }}
              >
                Rejected claim
              </div>
              <div
                style={{
                  position: "relative",
                  display: "inline-block",
                  marginTop: 14,
                  fontFamily: display,
                  fontWeight: 600,
                  fontSize: 52,
                  color: C.ink,
                  opacity: 1 - 0.45 * strike,
                  letterSpacing: "-0.02em",
                }}
              >
                “
                {r.claim.split(/(\S+)/).map((w, j) => (
                  <span
                    key={j}
                    style={{
                      color:
                        r.bad.includes(w.replace(/\.$/, "")) && scan > 0.3
                          ? C.critical
                          : undefined,
                      background:
                        r.bad.includes(w.replace(/\.$/, "")) && scan > 0.3
                          ? "rgba(255,107,94,.16)"
                          : undefined,
                      borderRadius: 6,
                    }}
                  >
                    {w}
                  </span>
                ))}
                ”
                <div
                  style={{
                    position: "absolute",
                    left: 0,
                    top: "54%",
                    height: 5,
                    width: `${100 * strike}%`,
                    background: C.critical,
                    borderRadius: 3,
                  }}
                />
                {/* scan bar */}
                <div
                  style={{
                    position: "absolute",
                    top: -10,
                    bottom: -10,
                    left: `${100 * scan}%`,
                    width: 4,
                    background: C.aqua,
                    boxShadow: `0 0 30px ${C.aqua}`,
                    opacity: scan > 0 && scan < 1 ? 1 : 0,
                  }}
                />
              </div>
              <div
                style={{
                  marginTop: 14,
                  fontFamily: mono,
                  fontSize: 28,
                  color: C.muted,
                }}
              >
                Reason: {r.reason}
              </div>
              <div
                style={{
                  position: "absolute",
                  right: 40,
                  top: 40,
                  padding: "12px 22px",
                  border: `3px solid ${C.critical}`,
                  borderRadius: 12,
                  color: C.critical,
                  fontFamily: mono,
                  fontWeight: 600,
                  fontSize: 30,
                  letterSpacing: ".1em",
                  rotate: "-8deg",
                  opacity: stamp,
                  scale: String(1.8 - 0.8 * stamp),
                }}
              >
                REMOVED
              </div>
            </div>
          );
        })}
      </AbsoluteFill>
    </AbsoluteFill>
  );
};

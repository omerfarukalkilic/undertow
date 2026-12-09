import React from "react";
import { AbsoluteFill, interpolate, useCurrentFrame } from "remotion";
import closes from "../jesus.json";
import { Bg, C, display, inOut, k, Kicker, out, Words } from "../ui";

// Real hourly closes of "So Did Jesus" (archived case file): +1,701% to the peak, then −92%.
const pts = (closes as [number, number][]).map(([, c]) => c);
const PEAK = pts.indexOf(Math.max(...pts));
const MIN = Math.min(...pts),
  MAX = Math.max(...pts);

const W = 1500,
  H = 560,
  X0 = 210,
  Y0 = 250;
const px = (i: number) => X0 + (i / (pts.length - 1)) * W;
const py = (v: number) =>
  Y0 +
  H -
  ((Math.log(v) - Math.log(MIN)) / (Math.log(MAX) - Math.log(MIN))) * H;

const path = (n: number, from = 0) => {
  const whole = Math.floor(n);
  let d = "";
  for (let i = from; i <= Math.min(whole, pts.length - 1); i++)
    d += `${i > from ? "L" : "M"}${px(i).toFixed(1)},${py(pts[i]).toFixed(1)}`;
  if (whole < pts.length - 1 && n > whole) {
    const t = n - whole;
    d += `L${(px(whole) + (px(whole + 1) - px(whole)) * t).toFixed(1)},${(py(pts[whole]) + (py(pts[whole + 1]) - py(pts[whole])) * t).toFixed(1)}`;
  }
  return d;
};
const headAt = (n: number) => {
  const i = Math.min(Math.floor(n), pts.length - 2),
    t = Math.min(1, n - i);
  return [
    px(i) + (px(i + 1) - px(i)) * t,
    py(pts[i]) + (py(pts[i + 1]) - py(pts[i])) * t,
  ];
};

// timeline (frames, 30 fps)
const RISE = [24, 135],
  FALL = [220, 305],
  SINK = 325;
export const INTRO_DUR = 483;

export const Intro: React.FC = () => {
  const f = useCurrentFrame();
  const n =
    f < FALL[0]
      ? k(f, RISE[0], RISE[1], 0, PEAK, inOut)
      : k(f, FALL[0], FALL[1], PEAK, pts.length - 1, inOut);
  const [hx, hy] = headAt(n);
  const falling = f >= FALL[0];
  const lineCol = falling ? C.critical : C.accent;

  // the number: counts up with the rise, flips to the drop
  const rise = Math.round(
    (pts[Math.min(Math.floor(n), PEAK)] / pts[0] - 1) * 100,
  );
  const drop = Math.round(
    (1 - pts[Math.min(Math.floor(n), pts.length - 1)] / pts[PEAK]) * 100,
  );
  const flip = k(f, FALL[0] - 4, FALL[0] + 8, 0, 1, inOut);
  const numPop =
    1 + 0.06 * Math.sin(Math.PI * k(f, RISE[1] - 4, RISE[1] + 12, 0, 1));

  // the waterline rises, the camera goes under it
  const sink = k(f, SINK, SINK + 60, 0, 1, inOut);
  const waterY = interpolate(sink, [0, 1], [1080, 330]);
  const camY = -160 * sink;
  const blur = 10 * k(f, SINK + 30, SINK + 90);

  return (
    <AbsoluteFill>
      <Bg tint={sink} />
      <AbsoluteFill
        style={{ translate: `0 ${camY}px`, filter: `blur(${blur}px)` }}
      >
        <svg width={1920} height={1080} style={{ position: "absolute" }}>
          <defs>
            <linearGradient id="fill" x1="0" x2="0" y1="0" y2="1">
              <stop offset="0" stopColor={lineCol} stopOpacity={0.28} />
              <stop offset="1" stopColor={lineCol} stopOpacity={0} />
            </linearGradient>
            <filter id="glow" x="-20%" y="-20%" width="140%" height="140%">
              <feGaussianBlur stdDeviation="9" result="b" />
              <feMerge>
                <feMergeNode in="b" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>
          </defs>
          {/* baseline ticks */}
          {[0, 1, 2, 3].map((i) => (
            <line
              key={i}
              x1={X0}
              x2={X0 + W}
              y1={Y0 + (H / 3) * i}
              y2={Y0 + (H / 3) * i}
              stroke="rgba(255,255,255,.05)"
              strokeDasharray="4 10"
            />
          ))}
          <path
            d={`${path(n)}L${hx},${Y0 + H}L${X0},${Y0 + H}Z`}
            fill="url(#fill)"
          />
          <path
            d={path(Math.min(n, PEAK))}
            fill="none"
            stroke={C.accent}
            strokeWidth={5}
            strokeLinejoin="round"
            strokeLinecap="round"
            filter="url(#glow)"
          />
          {falling && (
            <path
              d={path(n, PEAK)}
              fill="none"
              stroke={C.critical}
              strokeWidth={5}
              strokeLinejoin="round"
              strokeLinecap="round"
              filter="url(#glow)"
            />
          )}
          {f > RISE[0] && <circle cx={hx} cy={hy} r={11} fill={lineCol} />}
          {f > RISE[0] && (
            <circle
              cx={hx}
              cy={hy}
              r={11 + 26 * ((f % 30) / 30)}
              fill="none"
              stroke={lineCol}
              strokeOpacity={1 - (f % 30) / 30}
              strokeWidth={2}
            />
          )}
          {falling && (
            <circle
              cx={px(PEAK)}
              cy={py(pts[PEAK])}
              r={9}
              fill={C.accent}
              opacity={0.9}
            />
          )}
        </svg>

        {/* the number */}
        <div
          style={{
            position: "absolute",
            left: 110,
            top: 96,
            fontFamily: display,
            fontWeight: 800,
            fontSize: 230,
            letterSpacing: "-0.05em",
            lineHeight: 1,
            scale: String(numPop),
            transformOrigin: "left center",
          }}
        >
          <div
            style={{
              position: "absolute",
              color: C.accent,
              opacity: 1 - flip,
              translate: `0 ${-60 * flip}px`,
              textShadow: "0 0 80px rgba(230,250,113,.35)",
            }}
          >
            +{rise.toLocaleString("en-US")}%
          </div>
          <div
            style={{
              position: "absolute",
              color: C.critical,
              opacity: flip,
              translate: `0 ${60 * (1 - flip)}px`,
              textShadow: "0 0 80px rgba(255,107,94,.4)",
            }}
          >
            −{drop}%
          </div>
        </div>
      </AbsoluteFill>

      <Kicker
        at={6}
        color={C.muted}
        style={{ position: "absolute", left: 116, top: 62 }}
      >
        A real Solana token · archived case file
      </Kicker>

      <Words
        text="That's the surface."
        at={RISE[1] + 18}
        size={86}
        exitAt={FALL[0] - 10}
        style={{
          position: "absolute",
          right: 120,
          top: 170,
          textAlign: "right",
        }}
      />
      <Words
        text="69 hours later."
        at={FALL[0] + 30}
        size={60}
        color={C.muted}
        weight={600}
        exitAt={SINK + 6}
        style={{
          position: "absolute",
          right: 120,
          top: 190,
          textAlign: "right",
        }}
      />

      {/* the water surface */}
      <AbsoluteFill
        style={{
          top: waterY,
          background:
            "linear-gradient(180deg, rgba(111,227,214,.16), rgba(5,6,6,.0) 70%)",
          borderTop: `2px solid rgba(111,227,214,${0.8 * sink})`,
          boxShadow: `0 -30px 80px rgba(111,227,214,${0.25 * sink})`,
        }}
      />

      <AbsoluteFill
        style={{ justifyContent: "center", alignItems: "center", top: 120 }}
      >
        <Words
          text="What was underneath?"
          at={SINK + 56}
          size={128}
          hl={{ underneath: C.aqua }}
          stagger={5}
          exitAt={INTRO_DUR - 14}
        />
      </AbsoluteFill>

      {/* flash into the reveal */}
      <AbsoluteFill
        style={{
          background: C.aqua,
          opacity: k(f, INTRO_DUR - 6, INTRO_DUR, 0, 0.35, out),
        }}
      />
    </AbsoluteFill>
  );
};

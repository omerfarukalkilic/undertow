import React from "react";
import { AbsoluteFill, Img, staticFile, useCurrentFrame } from "remotion";
import { Bg, C, display, inOut, k, mono, Words } from "../ui";

export const CASES_DUR = 234;
/** The five archived case files fan out in depth. */
export const Cases: React.FC = () => {
  const f = useCurrentFrame();
  return (
    <AbsoluteFill>
      <Bg tint={0.3} />
      <AbsoluteFill style={{ alignItems: "center", top: 90 }}>
        <Words
          text="Real tokens. Archived as it happened."
          at={4}
          size={78}
          hl={{ Archived: C.aqua }}
        />
      </AbsoluteFill>
      <AbsoluteFill
        style={{
          justifyContent: "center",
          alignItems: "center",
          top: 140,
          perspective: 2000,
        }}
      >
        {[0, 1, 2, 3, 4].map((i) => {
          const s = 14 + i * 9;
          const spread = k(f, s, s + 44, 0, 1, inOut);
          const off = i - 2;
          return (
            <Img
              key={i}
              src={staticFile(`case${i}.png`)}
              style={{
                position: "absolute",
                width: 336,
                borderRadius: 14,
                boxShadow: "0 40px 90px rgba(0,0,0,.7)",
                transform: `translateX(${off * 340 * spread}px) translateY(${(1 - spread) * 300 + Math.abs(off) * 24}px) translateZ(${-Math.abs(off) * 80}px) rotateY(${-off * 9 * spread}deg) rotateZ(${off * 2.5 * spread}deg)`,
                opacity: k(f, s, s + 12),
                translate: `0 ${-8 * Math.sin((f + i * 12) / 22)}px`,
              }}
            />
          );
        })}
      </AbsoluteFill>
    </AbsoluteFill>
  );
};

export const OUTRO_DUR = 220;
export const Outro: React.FC = () => {
  const f = useCurrentFrame();
  return (
    <AbsoluteFill>
      <Bg tint={1} />
      <AbsoluteFill
        style={{ justifyContent: "center", alignItems: "center", top: -80 }}
      >
        <div
          style={{
            width: 200,
            height: 200,
            borderRadius: "50%",
            border: `2px solid ${C.aqua}`,
            position: "absolute",
            scale: String(k(f, 0, 40, 0.4, 9)),
            opacity: k(f, 0, 40, 0.6, 0),
          }}
        />
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 28,
            opacity: k(f, 0, 10),
            scale: String(k(f, 0, 24, 1.2, 1)),
          }}
        >
          <Img
            src={staticFile("logo.svg")}
            style={{ width: 120, height: 120, borderRadius: 28 }}
          />
          <div
            style={{
              fontFamily: display,
              fontWeight: 800,
              fontSize: 140,
              letterSpacing: "-0.05em",
              color: C.ink,
            }}
          >
            Undertow
          </div>
        </div>
        <div style={{ marginTop: 40, textAlign: "center" }}>
          <Words
            text="The chart shows the surface."
            at={20}
            size={64}
            weight={700}
          />
          <Words
            text="Undertow shows the current."
            at={34}
            size={64}
            weight={700}
            color={C.aqua}
          />
        </div>
        <div
          style={{
            marginTop: 56,
            fontFamily: mono,
            fontSize: 40,
            color: C.accent,
            opacity: k(f, 60, 74),
            translate: `0 ${k(f, 60, 80, 20, 0)}px`,
          }}
        >
          undertowscan.vercel.app
        </div>
      </AbsoluteFill>
      <div
        style={{
          position: "absolute",
          bottom: 60,
          width: "100%",
          textAlign: "center",
          fontFamily: mono,
          fontSize: 24,
          color: C.muted,
          opacity: k(f, 80, 96),
        }}
      >
        Data by CoinGecko API · Risk levels computed by Undertow · Not financial
        advice
      </div>
      <AbsoluteFill
        style={{
          background: "#000",
          opacity: k(f, OUTRO_DUR - 24, OUTRO_DUR, 0, 1, inOut),
        }}
      />
    </AbsoluteFill>
  );
};

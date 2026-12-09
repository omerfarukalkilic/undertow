import React from "react";
import {
  AbsoluteFill,
  Img,
  Sequence,
  staticFile,
  useCurrentFrame,
} from "remotion";
import { Video } from "@remotion/media";
import { Bg, Browser, C, display, inOut, k, mono, Tilt } from "../ui";

export const REVEAL_DUR = 315;

/** Logo and name land on the boom, then the site's own hero transition plays in a tilted browser. */
export const Reveal: React.FC = () => {
  const f = useCurrentFrame();
  const lift = k(f, 62, 100, 0, 1, inOut);
  const name = "Undertow";
  return (
    <AbsoluteFill>
      <Bg tint={1 - lift * 0.6} />
      {/* shockwave ring from the boom */}
      <AbsoluteFill style={{ justifyContent: "center", alignItems: "center" }}>
        <div
          style={{
            width: 200,
            height: 200,
            borderRadius: "50%",
            border: `2px solid ${C.aqua}`,
            scale: String(k(f, 0, 40, 0.4, 9)),
            opacity: k(f, 0, 40, 0.7, 0),
          }}
        />
      </AbsoluteFill>

      <AbsoluteFill
        style={{
          justifyContent: "center",
          alignItems: "center",
          translate: `0 ${-410 * lift}px`,
          scale: String(1 - 0.55 * lift),
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 36 }}>
          <Img
            src={staticFile("logo.svg")}
            style={{
              width: 150,
              height: 150,
              borderRadius: 34,
              scale: String(k(f, 0, 18, 0.3, 1)),
              rotate: `${k(f, 0, 22, -40, 0)}deg`,
              opacity: k(f, 0, 8),
            }}
          />
          <div
            style={{
              fontFamily: display,
              fontWeight: 800,
              fontSize: 170,
              letterSpacing: "-0.05em",
              color: C.ink,
              display: "flex",
            }}
          >
            {name.split("").map((ch, i) => (
              <span
                key={i}
                style={{
                  display: "inline-block",
                  opacity: k(f, 6 + i * 2, 16 + i * 2),
                  translate: `0 ${k(f, 6 + i * 2, 24 + i * 2, 60, 0)}px`,
                }}
              >
                {ch}
              </span>
            ))}
          </div>
        </div>
        <div
          style={{
            marginTop: 22,
            fontFamily: mono,
            fontSize: 30,
            letterSpacing: ".08em",
            color: C.aqua,
            opacity: k(f, 28, 44) * (1 - lift),
          }}
        >
          A risk agent for Solana tokens · built on CoinGecko data
        </div>
      </AbsoluteFill>

      <AbsoluteFill
        style={{
          justifyContent: "center",
          alignItems: "center",
          top: 150,
          opacity: k(f, 66, 84),
        }}
      >
        <Tilt
          a={66}
          b={150}
          rx={[34, 4]}
          ry={[0, 0]}
          s={[0.86, 1]}
          y={[420, 0]}
        >
          <Browser w={1480}>
            <Sequence from={66} layout="none">
              <Video
                src={staticFile("hero.mp4")}
                trimBefore={126}
                muted
                style={{ width: "100%", height: "100%" }}
              />
            </Sequence>
          </Browser>
        </Tilt>
      </AbsoluteFill>
    </AbsoluteFill>
  );
};

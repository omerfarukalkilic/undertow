import React from "react";
import { AbsoluteFill, Sequence, Series, staticFile } from "remotion";
import { Audio } from "@remotion/media";
import { Finish, WaveWipe } from "./ui";
import { Intro, INTRO_DUR } from "./scenes/Intro";
import { Reveal, REVEAL_DUR } from "./scenes/Reveal";
import { Pillars, PILLARS_DUR } from "./scenes/Pillars";
import { Ask, ASK_DUR, Markets, MARKETS_DUR, Report, REPORT_DUR, Verify, VERIFY_DUR } from "./scenes/Product";
import { Cases, CASES_DUR, Outro, OUTRO_DUR } from "./scenes/Close";

// Cuts follow "Glass Horizon": main theme enters 16.10 s, breakdown 48.3 s, final 64.10 s, fade 80.15 s
// (beat 0.75 s); scene lengths below land each cut on those points or on a beat.
const SCENES: [React.FC, number][] = [
  [Intro, INTRO_DUR],
  [Reveal, REVEAL_DUR],
  [Pillars, PILLARS_DUR],
  [Markets, MARKETS_DUR],
  [Report, REPORT_DUR],
  [Ask, ASK_DUR],
  [Verify, VERIFY_DUR],
  [Cases, CASES_DUR],
  [Outro, OUTRO_DUR],
];
export const PROMO_DUR = SCENES.reduce((a, [, d]) => a + d, 0);
const CUTS = SCENES.slice(0, -1).map((_, i) => SCENES.slice(0, i + 1).reduce((a, [, d]) => a + d, 0));

export const Promo: React.FC = () => (
  <AbsoluteFill style={{ background: "#050606" }}>
    <Series>
      {SCENES.map(([Scene, dur], i) => (
        <Series.Sequence key={i} durationInFrames={dur} premountFor={30}>
          <Scene />
        </Series.Sequence>
      ))}
    </Series>
    {/* the first cut is the drop: the intro's own flash covers it */}
    {CUTS.slice(1).map((c) => (
      <Sequence key={c} from={c - 9} durationInFrames={18} layout="none">
        <WaveWipe />
      </Sequence>
    ))}
    <Audio src={staticFile("music2.mp3")} volume={(f) => 0.89 * Math.min(1, (PROMO_DUR - f) / 45)} />
    <Finish />
  </AbsoluteFill>
);

import { Composition } from "remotion";
import { Intro, INTRO_DUR } from "./scenes/Intro";
import { Promo, PROMO_DUR } from "./Promo";

export const RemotionRoot: React.FC = () => {
  return (
    <>
      <Composition id="Promo" component={Promo} durationInFrames={PROMO_DUR} fps={30} width={1920} height={1080} />
      <Composition id="Intro" component={Intro} durationInFrames={INTRO_DUR} fps={30} width={1920} height={1080} />
    </>
  );
};

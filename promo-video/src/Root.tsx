import React from "react";
import { Composition } from "remotion";
import { EnditorPromo } from "./EnditorPromo";
import { TOTAL_DURATION, VIDEO_FPS, VIDEO_HEIGHT, VIDEO_WIDTH } from "./theme";

export const RemotionRoot: React.FC = () => {
  return (
    <Composition
      id="EnditorPromo"
      component={EnditorPromo}
      durationInFrames={TOTAL_DURATION}
      fps={VIDEO_FPS}
      width={VIDEO_WIDTH}
      height={VIDEO_HEIGHT}
      defaultProps={{ enableBgm: true }}
    />
  );
};

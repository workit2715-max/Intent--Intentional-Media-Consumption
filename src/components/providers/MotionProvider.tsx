"use client";

import * as React from "react";
import { LazyMotion, MotionConfig, domAnimation } from "framer-motion";
import { motionTokens } from "@/styles/tokens";

export const surfaceEnterTransition = {
  duration: motionTokens.durations.medium,
  ease: motionTokens.ease,
} as const;

export const stateChangeTransition = {
  duration: motionTokens.durations.fast,
  ease: motionTokens.ease,
} as const;

export const calmTransition = {
  duration: motionTokens.durations.slow,
  ease: motionTokens.ease,
} as const;

export function MotionProvider({ children }: { children: React.ReactNode }) {
  return (
    <MotionConfig reducedMotion="user" transition={surfaceEnterTransition}>
      <LazyMotion features={domAnimation} strict>
        {children}
      </LazyMotion>
    </MotionConfig>
  );
}

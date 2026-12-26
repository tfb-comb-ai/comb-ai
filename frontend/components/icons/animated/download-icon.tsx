"use client";

import { cn } from "@/lib/utils";
import { useHostHover } from "./host-hover";
import type { MotionStyle, SVGMotionProps, Variants } from "motion/react";
import { LazyMotion, domMin, m, useAnimation, useReducedMotion } from "motion/react";
import { forwardRef, useCallback, useImperativeHandle, useRef, type SVGAttributes } from "react";
export interface DownloadIconHandle {
  startAnimation: () => void;
  stopAnimation: () => void;
}

interface DownloadIconProps extends Omit<
  SVGAttributes<SVGSVGElement>,
  | "color"
  | "onDrag"
  | "onDragStart"
  | "onDragEnd"
  | "onAnimationStart"
  | "onAnimationEnd"
  | "onAnimationIteration"
> {
  size?: number;
  duration?: number;
  isAnimated?: boolean;
  color?: string;
}

const DownloadIcon = forwardRef<DownloadIconHandle, DownloadIconProps>(
  (
    {
      onMouseEnter,
      onMouseLeave,
      className,
      size = 24,
      duration = 0.6,
      isAnimated = true,
      color,
      ...props
    },
    ref,
  ) => {
    const controls = useAnimation();
    const reduced = useReducedMotion();
    const isControlled = useRef(false);

    useImperativeHandle(ref, () => {
      isControlled.current = true;
      return {
        startAnimation: () => (reduced ? controls.start("normal") : controls.start("animate")),
        stopAnimation: () => controls.start("normal"),
      };
    });

    const handleEnter = useCallback(
      (e?: React.MouseEvent<SVGSVGElement>) => {
        if (!isAnimated || reduced) return;
        if (!isControlled.current) controls.start("animate");
        else onMouseEnter?.(e as any);
      },
      [controls, reduced, isAnimated, onMouseEnter],
    );

    const handleLeave = useCallback(
      (e?: React.MouseEvent<SVGSVGElement>) => {
        if (!isControlled.current) controls.start("normal");
        else onMouseLeave?.(e as any);
      },
      [controls, onMouseLeave],
    );

    const svgRef = useRef<SVGSVGElement>(null);

    useHostHover(svgRef, handleEnter, handleLeave);

    const arrowVariants: Variants = {
      normal: { y: 0, opacity: 1 },
      animate: {
        y: [0, 4, -4, 0],
        opacity: [1, 0, 0, 1],
        transition: {
          duration: 0.8 * duration,
          ease: "easeInOut",
          times: [0, 0.4, 0.5, 1],
        },
      },
    };

    const trayVariants: Variants = {
      normal: { y: 0 },
      animate: {
        y: [0, 0, 1, 0],
        transition: {
          duration: 0.8 * duration,
          ease: "easeInOut",
          times: [0, 0.75, 0.9, 1],
        },
      },
    };

    return (
      <LazyMotion features={domMin} strict>
        <m.svg
          xmlns="http://www.w3.org/2000/svg"
          width={size}
          height={size}
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          animate={controls}
          initial="normal"
          ref={svgRef}
          className={cn("lucide lucide-download shrink-0", className)}
          {...(props as SVGMotionProps<SVGSVGElement>)}
          style={{ color, ...props.style } as MotionStyle}
        >
          <m.g variants={arrowVariants}>
            <path d="M12 15V3" />
            <path d="m7 10 5 5 5-5" />
          </m.g>
          <m.path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" variants={trayVariants} />
        </m.svg>
      </LazyMotion>
    );
  },
);

DownloadIcon.displayName = "DownloadIcon";
export { DownloadIcon };

"use client";

import { cn } from "@/lib/utils";
import { useHostHover } from "./host-hover";
import type { MotionStyle, SVGMotionProps, Variants } from "motion/react";
import { LazyMotion, domMin, m, useAnimation, useReducedMotion } from "motion/react";
import { forwardRef, useCallback, useImperativeHandle, useRef, type SVGAttributes } from "react";
export interface HistoryIconHandle {
  startAnimation: () => void;
  stopAnimation: () => void;
}

interface HistoryIconProps extends Omit<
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

const HistoryIcon = forwardRef<HistoryIconHandle, HistoryIconProps>(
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

    const minuteVariants: Variants = {
      normal: { rotate: 0, transition: { duration: 0 } },
      animate: {
        rotate: [0, -360],
        transition: { duration: 0.9 * duration, ease: "easeInOut" },
      },
    };

    const arrowVariants: Variants = {
      normal: { x: 0, y: 0 },
      animate: {
        x: [0, -1.5, 0.5, 0],
        y: [0, -1.5, 0.5, 0],
        transition: {
          duration: 0.6 * duration,
          ease: "easeInOut",
          times: [0, 0.35, 0.7, 1],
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
          className={cn("lucide lucide-history shrink-0", className)}
          {...(props as SVGMotionProps<SVGSVGElement>)}
          style={{ color, ...props.style } as MotionStyle}
        >
          <path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
          <m.path d="M3 3v5h5" variants={arrowVariants} />
          <m.path
            d="M12 7v5"
            variants={minuteVariants}
            style={{ transformBox: "view-box", originX: "12px", originY: "12px" }}
          />
          <path d="M12 12l4 2" />
        </m.svg>
      </LazyMotion>
    );
  },
);

HistoryIcon.displayName = "HistoryIcon";
export { HistoryIcon };

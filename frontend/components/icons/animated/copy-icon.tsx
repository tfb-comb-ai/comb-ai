"use client";

import { cn } from "@/lib/utils";
import { useHostHover } from "./host-hover";
import type { MotionStyle, SVGMotionProps, Variants } from "motion/react";
import { LazyMotion, domMin, m, useAnimation, useReducedMotion } from "motion/react";
import { forwardRef, useCallback, useImperativeHandle, useRef, type SVGAttributes } from "react";
export interface CopyIconHandle {
  startAnimation: () => void;
  stopAnimation: () => void;
}

interface CopyIconProps extends Omit<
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

const CopyIcon = forwardRef<CopyIconHandle, CopyIconProps>(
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

    const frontVariants: Variants = {
      normal: { x: 0, y: 0, rotate: 0, transition: { duration: 0 } },
      animate: {
        x: [0, -3, 0],
        y: [0, -3, 0],
        rotate: [0, 360],
        transition: { duration: 0.9 * duration, ease: "easeInOut" },
      },
    };

    const backVariants: Variants = {
      normal: { x: 0, y: 0 },
      animate: {
        x: [0, 3, 0],
        y: [0, 3, 0],
        transition: { duration: 0.9 * duration, ease: "easeInOut" },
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
          className={cn("lucide lucide-copy shrink-0", className)}
          {...(props as SVGMotionProps<SVGSVGElement>)}
          style={{ color, ...props.style } as MotionStyle}
        >
          <m.rect
            width="14"
            height="14"
            x="8"
            y="8"
            rx="2"
            ry="2"
            variants={frontVariants}
            style={{ transformBox: "view-box", originX: "15px", originY: "15px" }}
          />
          <m.path
            d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"
            variants={backVariants}
          />
        </m.svg>
      </LazyMotion>
    );
  },
);

CopyIcon.displayName = "CopyIcon";
export { CopyIcon };

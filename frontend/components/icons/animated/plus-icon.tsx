"use client";

import { cn } from "@/lib/utils";
import { useHostHover } from "./host-hover";
import type { MotionStyle, SVGMotionProps, Variants } from "motion/react";
import { LazyMotion, domMin, m, useAnimation, useReducedMotion } from "motion/react";
import { forwardRef, useCallback, useImperativeHandle, useRef, type SVGAttributes } from "react";
export interface PlusIconHandle {
  startAnimation: () => void;
  stopAnimation: () => void;
}

interface PlusIconProps extends Omit<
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

const PlusIcon = forwardRef<PlusIconHandle, PlusIconProps>(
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

    const popVariants: Variants = {
      normal: { rotate: 0, scale: 1, transition: { duration: 0 } },
      animate: {
        rotate: [0, 90],
        scale: [1, 1.2, 1],
        transition: { duration: 0.5 * duration, ease: "easeInOut" },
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
          className={cn("lucide lucide-plus shrink-0", className)}
          {...(props as SVGMotionProps<SVGSVGElement>)}
          style={{ color, ...props.style } as MotionStyle}
        >
          <m.path
            d="M5 12h14M12 5v14"
            variants={popVariants}
            style={{ transformBox: "view-box", originX: "12px", originY: "12px" }}
          />
        </m.svg>
      </LazyMotion>
    );
  },
);

PlusIcon.displayName = "PlusIcon";
export { PlusIcon };

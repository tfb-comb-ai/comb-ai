"use client";

import { cn } from "@/lib/utils";
import { useHostHover } from "./host-hover";
import type { MotionStyle, SVGMotionProps, Variants } from "motion/react";
import { LazyMotion, domMin, m, useAnimation, useReducedMotion } from "motion/react";
import { forwardRef, useCallback, useImperativeHandle, useRef, type SVGAttributes } from "react";
export interface PanelRightCloseIconHandle {
  startAnimation: () => void;
  stopAnimation: () => void;
}

interface PanelRightCloseIconProps extends Omit<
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

const PanelRightCloseIcon = forwardRef<PanelRightCloseIconHandle, PanelRightCloseIconProps>(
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

    const chevronVariants: Variants = {
      normal: { x: 0 },
      animate: {
        x: [0, 2.5, 0, 2.5, 0],
        transition: {
          duration: 0.8 * duration,
          ease: "easeInOut",
          times: [0, 0.25, 0.5, 0.75, 1],
        },
      },
    };

    const dividerVariants: Variants = {
      normal: { x: 0 },
      animate: {
        x: [0, 2, 0],
        transition: { duration: 0.6 * duration, ease: "easeInOut" },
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
          className={cn("lucide lucide-panel-right-close shrink-0", className)}
          {...(props as SVGMotionProps<SVGSVGElement>)}
          style={{ color, ...props.style } as MotionStyle}
        >
          <rect width="18" height="18" x="3" y="3" rx="2" />
          <m.path d="M15 3v18" variants={dividerVariants} />
          <m.path d="m8 9 3 3-3 3" variants={chevronVariants} />
        </m.svg>
      </LazyMotion>
    );
  },
);

PanelRightCloseIcon.displayName = "PanelRightCloseIcon";
export { PanelRightCloseIcon };

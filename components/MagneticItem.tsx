import React, { useRef, useState } from 'react';
import { motion, animate, useMotionValue, useMotionTemplate, useTransform, useReducedMotion } from 'framer-motion';
import { usePointer } from './PointerContext';
import { InteractionVariant } from '../types';

// Extra hit area while hovered, so leaving takes slightly more travel than
// entering (iPadOS-style stickiness; avoids flicker along edges).
const HOVER_HYSTERESIS = 6;

// The highlight platter IS the pointer morphing: it starts with the cursor's
// exact on-screen rect, corners and brightness, then grows to the full item.
// Softer than the cursor's position spring so the growth stays visible on
// large items such as list rows.
const GROW_SPRING = { type: 'spring', stiffness: 300, damping: 30, mass: 0.6 } as const;
// Moving straight from one highlighted item to the next: a quick slide.
const SLIDE_SPRING = { type: 'spring', stiffness: 1000, damping: 42, mass: 0.35 } as const;
const PLATTER_ALPHA = 0.1;
const DOT_ALPHA = 0.55; // white at this alpha on the dark UI ~ the solid grey cursor dot

interface MagneticItemProps {
  children: React.ReactNode;
  className?: string;
  borderRadius?: number;
  onClick?: () => void;
  variant?: InteractionVariant;
  hitAreaPadding?: number;
}

export const MagneticItem: React.FC<MagneticItemProps> = ({ 
  children, 
  className = "", 
  borderRadius = 12,
  onClick,
  variant = 'lift', // Default to 'lift' as it's the most common "magnetic" behavior
  hitAreaPadding = 0
}) => {
  const ref = useRef<HTMLDivElement>(null);
  const { setHoverState, cursorRef } = usePointer();
  const [position, setPosition] = useState({ x: 0, y: 0 });
  const [isHoveredLocal, setIsHoveredLocal] = useState(false);
  const [isPressed, setIsPressed] = useState(false);

  // Pointer position inside the item, for the sheen that follows the pointer.
  const localX = useMotionValue(0);
  const localY = useMotionValue(0);
  const highlightSheen = useMotionTemplate`radial-gradient(circle at ${localX}px ${localY}px, rgba(255, 255, 255, 0.16), transparent 70%)`;
  const liftSheen = useMotionTemplate`radial-gradient(circle at ${localX}px ${localY}px, rgba(255, 255, 255, 0.28), transparent 65%)`;

  // Highlight platter growth: 0 = dot at the entry point, 1 = full item.
  const reduceMotion = useReducedMotion();
  const grow = useMotionValue(1);
  // Start shape: the platter box is shifted so its centre sits on the
  // pointer's centre (dx, dy) and clipped to the pointer's size (insetX/Y).
  // It may start outside the item, e.g. on the previous row, and slide in.
  const growFrom = useRef({ dx: 0, dy: 0, insetX: 0, insetY: 0, radius: borderRadius, alpha: PLATTER_ALPHA });
  const lerpFrom = (a: number, b: number, g: number) => a + (b - a) * g;
  const platterX = useTransform(grow, (g) => lerpFrom(growFrom.current.dx, 0, g));
  const platterY = useTransform(grow, (g) => lerpFrom(growFrom.current.dy, 0, g));
  const platterClip = useTransform(grow, (g) => {
    const f = growFrom.current;
    const ix = Math.max(0, lerpFrom(f.insetX, 0, g));
    const iy = Math.max(0, lerpFrom(f.insetY, 0, g));
    const r = Math.max(0, lerpFrom(f.radius, borderRadius, g));
    return `inset(${iy}px ${ix}px round ${r}px)`;
  });
  const platterColor = useTransform(grow, (g) => `rgba(255, 255, 255, ${lerpFrom(growFrom.current.alpha, PLATTER_ALPHA, g)})`);

  // Capture where the pointer currently is on screen (its rect, corners and
  // whether it is showing) as the platter's start shape.
  // Returns true when starting from another item's highlight (a slide).
  const captureStartShape = (e: React.MouseEvent): boolean => {
    const item = getLayoutRect();
    const cursor = cursorRef.current;
    const cr = cursor?.getBoundingClientRect();
    let w = 16, h = 16, cx = e.clientX - item.left, cy = e.clientY - item.top, radius = 8, alpha = DOT_ALPHA;
    let fromHighlight = false;
    if (cursor && cr && cr.width > 0) {
      const style = getComputedStyle(cursor);
      w = cr.width; h = cr.height;
      radius = parseFloat(style.borderTopLeftRadius) || 0;
      if (parseFloat(style.opacity) > 0.5) {
        // Visible dot: it sits on the pointer, and the event has the pointer's
        // newest position (the DOM rect can be a frame behind).
        alpha = DOT_ALPHA;
      } else {
        // Hidden cursor = we came straight from another highlight: start from
        // that highlight's rect (which the hidden cursor tracks), dim.
        cx = cr.left + w / 2 - item.left;
        cy = cr.top + h / 2 - item.top;
        alpha = PLATTER_ALPHA;
        fromHighlight = true;
      }
    }
    w = Math.min(w, item.width);
    h = Math.min(h, item.height);
    growFrom.current = {
      dx: cx - item.width / 2,
      dy: cy - item.height / 2,
      insetX: (item.width - w) / 2,
      insetY: (item.height - h) / 2,
      radius: Math.min(radius, w / 2, h / 2),
      alpha,
    };
    return fromHighlight;
  };

  // Configuration based on variant
  const config = {
    lift: { scale: 1.1, parallaxStrength: 6, cursorType: 'button' as const },
    highlight: { scale: 1.0, parallaxStrength: 8, cursorType: 'button' as const },
    hover: { scale: 1.02, parallaxStrength: 0, cursorType: 'default' as const }, // Scale slightly, no parallax
  };
  
  const currentConfig = variant ? config[variant] : config.lift;

  // Layout box of the visual element, ignoring its own lift/parallax transform.
  // getBoundingClientRect() would include that transform, so re-entering while
  // the item is still scaled/shifted measured the wrong size and centre.
  const getLayoutRect = () => {
    const el = ref.current!;
    const wrapper = el.offsetParent as HTMLElement | null; // the `relative` wrapper (never transformed)
    const base = (wrapper ?? el).getBoundingClientRect();
    return {
      left: base.left + (wrapper ? el.offsetLeft : 0),
      top: base.top + (wrapper ? el.offsetTop : 0),
      width: el.offsetWidth,
      height: el.offsetHeight,
    };
  };

  const handleMouseEnter = (e: React.MouseEvent<HTMLDivElement>) => {
    setIsHoveredLocal(true);
    if (ref.current) {
      if (variant === 'highlight') {
        // The pointer turns into the platter: start from its exact shape, then grow.
        const slide = captureStartShape(e);
        if (reduceMotion) {
          grow.jump(1);
        } else {
          grow.jump(0);
          animate(grow, 1, slide ? SLIDE_SPRING : GROW_SPRING);
        }
      }
      // Important: We calculate the rect of the INNER visual element, not the padded wrapper.
      // This ensures the cursor snaps to the visible button size.
      const shouldSnap = variant !== 'hover';

      setHoverState({
        isHovered: true,
        type: shouldSnap ? 'button' : 'default',
        rect: getLayoutRect(),
        getRect: getLayoutRect,
        borderRadius,
        variant,
        magneticStrength: currentConfig.parallaxStrength,
        isPressed: false
      });
    }
  };

  const handleMouseLeave = () => {
    setIsHoveredLocal(false);
    setIsPressed(false);
    setHoverState({
      isHovered: false,
      type: 'default',
      rect: { width: 0, height: 0, top: 0, left: 0 },
      borderRadius: 0,
      variant: null,
      magneticStrength: 0,
      isPressed: false
    });
    setPosition({ x: 0, y: 0 });
  };

  const handleMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!ref.current) return;
    
    const { clientX, clientY } = e;
    // Calculate distance relative to the center of the visual element
    const { left, top, width, height } = getLayoutRect();
    
    const centerX = left + width / 2;
    const centerY = top + height / 2;
    
    const x = clientX - centerX;
    const y = clientY - centerY;

    localX.set(clientX - left);
    localY.set(clientY - top);
    
    const strength = currentConfig.parallaxStrength;
    
    // If strength is 0, disable movement
    if (strength === 0) {
      setPosition({ x: 0, y: 0 });
    } else {
      setPosition({ x: x / strength, y: y / strength });
    }
  };

  const handleMouseDown = () => {
    setIsPressed(true);
    setHoverState(prev => ({ ...prev, isPressed: true }));
  };
  
  const handleMouseUp = () => {
    setIsPressed(false);
    setHoverState(prev => ({ ...prev, isPressed: false }));
  };

  const hitPadding = hitAreaPadding + (isHoveredLocal ? HOVER_HYSTERESIS : 0);
  const fade = { duration: 0.15, ease: 'easeOut' } as const;

  return (
    <div 
      className={`relative group shrink-0`} // 'group' on wrapper allows group-hover styles on children to trigger in the padded zone
      style={{ 
        padding: hitPadding, 
        margin: -hitPadding, // Negative margin compensates for padding to preserve layout flow
        zIndex: isHoveredLocal ? 30 : undefined, // keep the grown hit area above neighbours
      }}
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
      onMouseMove={handleMouseMove}
      onMouseDown={handleMouseDown}
      onMouseUp={handleMouseUp}
      onClick={onClick}
    >
      <motion.div
        ref={ref}
        className={`relative z-10 flex items-center justify-center cursor-none ${className}`}
        animate={{ 
          x: position.x, 
          y: position.y,
          scale: isPressed ? 0.95 : (isHoveredLocal ? currentConfig.scale : 1) 
        }}
        // Synced spring physics with Cursor.tsx (stiffness: 400, damping: 28, mass: 0.5)
        transition={{ type: "spring", stiffness: 400, damping: 28, mass: 0.5 }}
        style={{ borderRadius }}
      >
        {variant === 'highlight' && (
          // Highlight: a platter BEHIND the content (z -1 inside this element's
          // stacking context), so icons and labels stay crisp on top of it.
          <motion.div
            aria-hidden
            className="pointer-events-none absolute inset-0"
            style={{ borderRadius, zIndex: -1, backgroundColor: platterColor, backgroundImage: highlightSheen, clipPath: platterClip, x: platterX, y: platterY }}
            initial={false}
            // Instant both ways: the cursor takes over in the same frame.
            animate={{ opacity: isHoveredLocal ? 1 : 0 }}
            transition={{ duration: 0 }}
          />
        )}
        {variant === 'lift' && (
          // Lift: the item itself rises with a soft shadow underneath.
          <motion.div
            aria-hidden
            className="pointer-events-none absolute inset-0"
            style={{ borderRadius, zIndex: -1, boxShadow: '0 10px 24px rgba(0, 0, 0, 0.45), 0 2px 6px rgba(0, 0, 0, 0.3)' }}
            initial={false}
            animate={{ opacity: isHoveredLocal ? 1 : 0 }}
            transition={fade}
          />
        )}
        {children}
        {variant === 'lift' && (
          // ...and a specular sheen on top that follows the pointer.
          <motion.div
            aria-hidden
            className="pointer-events-none absolute inset-0"
            style={{ borderRadius, backgroundImage: liftSheen }}
            initial={false}
            animate={{ opacity: isHoveredLocal ? 1 : 0 }}
            transition={fade}
          />
        )}
      </motion.div>
    </div>
  );
};
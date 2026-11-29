import React, { useRef, useState } from 'react';
import { motion, useMotionValue, useMotionTemplate } from 'framer-motion';
import { usePointer } from './PointerContext';
import { InteractionVariant } from '../types';

// Extra hit area while hovered, so leaving takes slightly more travel than
// entering (iPadOS-style stickiness; avoids flicker along edges).
const HOVER_HYSTERESIS = 6;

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
  const { setHoverState } = usePointer();
  const [position, setPosition] = useState({ x: 0, y: 0 });
  const [isHoveredLocal, setIsHoveredLocal] = useState(false);
  const [isPressed, setIsPressed] = useState(false);

  // Pointer position inside the item, for the sheen that follows the pointer.
  const localX = useMotionValue(0);
  const localY = useMotionValue(0);
  const highlightSheen = useMotionTemplate`radial-gradient(circle at ${localX}px ${localY}px, rgba(255, 255, 255, 0.16), transparent 70%)`;
  const liftSheen = useMotionTemplate`radial-gradient(circle at ${localX}px ${localY}px, rgba(255, 255, 255, 0.28), transparent 65%)`;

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

  const handleMouseEnter = () => {
    setIsHoveredLocal(true);
    if (ref.current) {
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
            style={{ borderRadius, zIndex: -1, backgroundColor: 'rgba(255, 255, 255, 0.1)', backgroundImage: highlightSheen }}
            initial={false}
            animate={{ opacity: isHoveredLocal ? 1 : 0 }}
            transition={fade}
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
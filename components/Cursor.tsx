import React, { useEffect, useRef, useState } from 'react';
import { motion, animate, useMotionValue, useSpring, useTransform, AnimatePresence, useMotionTemplate } from 'framer-motion';
import { usePointer } from './PointerContext';
import { Plus } from 'lucide-react';
import { snapCaret } from './textCaret';

// Shape morphs (size changes between dot / button / I-beam).
const SPRING_OPTIONS = {
  stiffness: 400,
  damping: 28,
  mass: 0.5,
};

// Position when snapped to a button, and the hand-off back to the real
// pointer after leaving one: quick, near-critically damped, no overshoot.
const POSITION_SPRING_OPTIONS = {
  stiffness: 700,
  damping: 35,
  mass: 0.4,
};

// Text I-beam hops between discrete caret positions; a slightly soft spring
// makes each hop glide into place like iPadOS instead of teleporting.
const TEXT_SPRING_OPTIONS = {
  stiffness: 800,
  damping: 32,
  mass: 0.3,
};

export const Cursor: React.FC = () => {
  const { hoverState } = usePointer();
  const { isHovered, type, rect, borderRadius, variant, magneticStrength, isPressed, element, getRect } = hoverState;

  // Hidden until the pointer is first seen, and while it is outside the window.
  const [visible, setVisible] = useState(false);

  // Raw mouse position for gradient tracking
  const rawMouseX = useMotionValue(0);
  const rawMouseY = useMotionValue(0);

  // Position used while snapped to a button or text. Driven with animate()
  // only while snapped, so it never lags behind in the background and every
  // snap starts from where the cursor actually is on screen.
  const cursorX = useMotionValue(0);
  const cursorY = useMotionValue(0);
  const snapTarget = useRef<{ x: number; y: number } | null>(null);

  // Free mode (default dot, crosshair): the cursor sits exactly on the pointer,
  // plus an offset that springs to 0 after leaving a snapped element. This
  // removes follow lag while keeping the hand-off animated.
  const isFree = !(isHovered && (type === 'button' || type === 'text'));
  const free = useMotionValue(1);
  const freeOffsetX = useMotionValue(0);
  const freeOffsetY = useMotionValue(0);

  const posX = useTransform([free, rawMouseX, freeOffsetX, cursorX], ([f, m, o, c]: any[]) => (f ? m + o : c));
  const posY = useTransform([free, rawMouseY, freeOffsetY, cursorY], ([f, m, o, c]: any[]) => (f ? m + o : c));

  // Dimensions
  const width = useSpring(16, SPRING_OPTIONS);
  const height = useSpring(16, SPRING_OPTIONS);

  // Hand off between free and snapped modes from wherever the cursor is now.
  const wasFree = useRef(true);
  useEffect(() => {
    if (isFree === wasFree.current) return;
    // Current on-screen position, computed from sources (not the derived
    // posX/posY, which can be a frame stale).
    const x = wasFree.current ? rawMouseX.get() + freeOffsetX.get() : cursorX.get();
    const y = wasFree.current ? rawMouseY.get() + freeOffsetY.get() : cursorY.get();
    if (isFree) {
      freeOffsetX.jump(x - rawMouseX.get());
      freeOffsetY.jump(y - rawMouseY.get());
      animate(freeOffsetX, 0, { type: 'spring', ...POSITION_SPRING_OPTIONS });
      animate(freeOffsetY, 0, { type: 'spring', ...POSITION_SPRING_OPTIONS });
    } else {
      freeOffsetX.stop();
      freeOffsetY.stop();
      cursorX.stop();
      cursorY.stop();
      cursorX.jump(x);
      cursorY.jump(y);
      snapTarget.current = null;
    }
    free.set(isFree ? 1 : 0);
    wasFree.current = isFree;
    // Runs before the positioning effect below so the snapped spring starts
    // from the current on-screen position.
  }, [isFree, free, freeOffsetX, freeOffsetY, rawMouseX, rawMouseY, cursorX, cursorY]);

  // Track the pointer on mouseover too: it fires before mousemove, and the
  // snap hand-off must start from the pointer's newest position.
  useEffect(() => {
    const track = (e: MouseEvent) => {
      rawMouseX.set(e.clientX);
      rawMouseY.set(e.clientY);
      setVisible(true);
    };
    const show = () => setVisible(true);
    const hide = () => setVisible(false);
    window.addEventListener('mouseover', track, true);
    window.addEventListener('mousemove', show, true);
    document.documentElement.addEventListener('mouseleave', hide);
    window.addEventListener('blur', hide);
    return () => {
      window.removeEventListener('mouseover', track, true);
      window.removeEventListener('mousemove', show, true);
      document.documentElement.removeEventListener('mouseleave', hide);
      window.removeEventListener('blur', hide);
    };
  }, [rawMouseX, rawMouseY]);

  useEffect(() => {
    const springOptions = type === 'text' ? TEXT_SPRING_OPTIONS : POSITION_SPRING_OPTIONS;
    // Retarget the snapped position; animate() keeps the current velocity.
    const snapTo = (x: number, y: number) => {
      const prev = snapTarget.current;
      if (prev && prev.x === x && prev.y === y) return;
      snapTarget.current = { x, y };
      animate(cursorX, x, { type: 'spring', ...springOptions });
      animate(cursorY, y, { type: 'spring', ...springOptions });
    };

    // The hovered element's rect, re-measured when the page scrolls or
    // resizes under a still pointer (no mousemove fires then).
    let liveRect = rect;

    // Extract update logic so we can call it both on mouse move AND when state changes (like click)
    const updateCursor = (clientX: number, clientY: number) => {
      const rect = liveRect;
      if (isHovered && type === 'button') {
        // MAGNETIC SNAP (BUTTONS - LIFT & HIGHLIGHT)
        const centerX = rect.left + rect.width / 2;
        const centerY = rect.top + rect.height / 2;
        
        const offsetX = clientX - centerX;
        const offsetY = clientY - centerY;
        
        // Magnetic pull
        const strength = magneticStrength || 10;
        const factor = strength === 0 ? 0 : 1 / strength;

        snapTo(centerX + offsetX * factor, centerY + offsetY * factor);

        // Apply scale factor
        // If pressed: 0.95 (matches MagneticItem pressed state)
        // If lift: 1.1 (matches MagneticItem lift state)
        // Default: 1.0
        let scale = 1;
        if (isPressed) {
          scale = 0.95; 
        } else if (variant === 'lift') {
          scale = 1.1;
        }

        width.set(rect.width * scale);
        height.set(rect.height * scale);
      } else if (isHovered && type === 'text') {
        // I-BEAM (TEXT): snap to the insertion point and line a click would
        // land on, rather than the raw pointer position.
        const snap = element ? snapCaret(element, clientX, clientY) : null;
        if (snap) {
          snapTo(snap.x, snap.y);
          height.set(Math.max(snap.height, 14));
        } else {
          snapTo(clientX, clientY);
          height.set(24);
        }
        width.set(3);
      } else if (isHovered && type === 'crosshair') {
        // CROSSHAIR (free mode: follows the pointer directly)
        width.set(32);
        height.set(32);
      } else {
        // DEFAULT DOT (free mode: follows the pointer directly)
        width.set(16);
        height.set(16);
      }
    };

    const handleMouseMove = (e: MouseEvent) => {
      const { clientX, clientY } = e;
      // Always update raw mouse position
      rawMouseX.set(clientX);
      rawMouseY.set(clientY);
      updateCursor(clientX, clientY);
    };

    const handleLayoutChange = () => {
      if (!isHovered) return;
      if (getRect) liveRect = getRect();
      updateCursor(rawMouseX.get(), rawMouseY.get());
    };

    // Trigger immediate update in case state changed without mouse movement (e.g. click)
    updateCursor(rawMouseX.get(), rawMouseY.get());

    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('scroll', handleLayoutChange, true); // capture: catches scrolling containers too
    window.addEventListener('resize', handleLayoutChange);
    return () => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('scroll', handleLayoutChange, true);
      window.removeEventListener('resize', handleLayoutChange);
    };
  }, [isHovered, type, rect, getRect, cursorX, cursorY, width, height, magneticStrength, rawMouseX, rawMouseY, variant, isPressed, element]);

  // Adjust positioning to be centered on the coordinate
  const translateX = useTransform([posX, width], ([x, w]: any[]) => x - w / 2);
  const translateY = useTransform([posY, height], ([y, h]: any[]) => y - h / 2);

  // --- Dynamic Gradient Highlight Logic ---
  // Use rawMouseX/Y to track the actual mouse pointer relative to the cursor's current position
  const relativeX = useTransform([rawMouseX, posX, width], ([m, c, w]: any[]) => m - (c - w / 2));
  const relativeY = useTransform([rawMouseY, posY, height], ([m, c, h]: any[]) => m - (c - h / 2));
  
  // Dynamic radius for the spotlight
  // Simplified calculation based on user suggestion: 80% of the largest dimension
  const highlightRadius = useTransform([width, height], ([w, h]: any[]) => Math.max(w, h) * 0.8);
  
  // 1. Dynamic highlight (Spotlight) - Rendered FIRST (Top layer)
  const dynamicHighlight = useMotionTemplate`radial-gradient(${highlightRadius}px circle at ${relativeX}px ${relativeY}px, rgba(255, 255, 255, 0.25), transparent 100%)`;
  
  // Determine base background color for smooth transitions
  const getBaseColor = () => {
    switch (type) {
      case 'button':
        return "rgba(255, 255, 255, 0.1)"; // Static part of button
      case 'text':
        return "rgba(96, 165, 250, 1)";    // Text blue
      case 'crosshair':
        return "rgba(255, 255, 255, 0)";   // Transparent
      case 'default':
      default:
        return "rgba(255, 255, 255, 0.5)"; // Default dot
    }
  };

  return (
    <motion.div
      className="fixed pointer-events-none z-50 flex items-center justify-center overflow-hidden"
      style={{
        x: translateX,
        y: translateY,
        width,
        height,
        borderRadius: type === 'text' ? 1.5 : (isHovered && borderRadius ? borderRadius : 20),
      }}
      initial={{ opacity: 0 }}
      animate={{
        opacity: visible ? 1 : 0,
        backgroundColor: getBaseColor(),
      }}
      transition={{ 
        duration: 0.15,
        // Specific transition for shape properties to match the spring feel
        borderRadius: { type: "spring", stiffness: 300, damping: 30 },
        backgroundColor: { duration: 0.3, ease: "easeInOut" } // Smoother color transition
      }}
    >
      {/* Spotlight Layer for Button (fades in/out) */}
      <motion.div 
        className="absolute inset-0"
        style={{
            background: dynamicHighlight, 
        }}
        initial={{ opacity: 0 }}
        animate={{ opacity: type === 'button' ? 1 : 0 }}
        transition={{ duration: 0.3, ease: "easeInOut" }}
      />

      <AnimatePresence mode="wait">
        {type === 'crosshair' && (
          <motion.div
            key="crosshair"
            initial={{ scale: 0, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            exit={{ scale: 0, opacity: 0 }}
            transition={{ duration: 0.2 }}
          >
            <Plus className="text-white" size={24} strokeWidth={1.5} />
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  );
};
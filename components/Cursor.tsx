import React, { useEffect, useRef, useState } from 'react';
import { motion, animate, useMotionValue, useSpring, useTransform, useReducedMotion, AnimatePresence } from 'framer-motion';
import { usePointer } from './PointerContext';
import { Plus } from 'lucide-react';
import { snapCaret } from './textCaret';

// Position when snapped to a button, the hand-off back to the real pointer
// after leaving one, and shape morphs (size and corner radius), so a morph
// reads as one motion: quick, near-critically damped, no overshoot.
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
  const { hoverState, cursorRef } = usePointer();
  const { isHovered, type, rect, borderRadius, variant, magneticStrength, isPressed, element, getRect } = hoverState;

  // Hidden until the pointer is first seen, and while it is outside the window.
  const [visible, setVisible] = useState(false);
  // Mouse button held anywhere (shrinks and darkens the dot).
  const [pressed, setPressed] = useState(false);
  // Only draw a pointer when the device has a fine pointer (mouse/trackpad).
  const [hasFinePointer, setHasFinePointer] = useState(
    () => typeof window === 'undefined' || window.matchMedia('(any-pointer: fine)').matches
  );
  const reduceMotion = useReducedMotion();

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
  const width = useSpring(16, POSITION_SPRING_OPTIONS);
  const height = useSpring(16, POSITION_SPRING_OPTIONS);

  // Hand off between free and snapped modes from wherever the cursor is now.
  const wasFree = useRef(true);
  useEffect(() => {
    if (isFree === wasFree.current) return;
    // Current on-screen position, computed from sources (not the derived
    // posX/posY, which can be a frame stale).
    const x = wasFree.current ? rawMouseX.get() + freeOffsetX.get() : cursorX.get();
    const y = wasFree.current ? rawMouseY.get() + freeOffsetY.get() : cursorY.get();
    if (isFree) {
      if (reduceMotion) {
        freeOffsetX.jump(0);
        freeOffsetY.jump(0);
      } else {
        freeOffsetX.jump(x - rawMouseX.get());
        freeOffsetY.jump(y - rawMouseY.get());
        animate(freeOffsetX, 0, { type: 'spring', ...POSITION_SPRING_OPTIONS });
        animate(freeOffsetY, 0, { type: 'spring', ...POSITION_SPRING_OPTIONS });
      }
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
  }, [isFree, reduceMotion, free, freeOffsetX, freeOffsetY, rawMouseX, rawMouseY, cursorX, cursorY]);

  // Track the pointer on mouseover too: it fires before mousemove, and the
  // snap hand-off must start from the pointer's newest position.
  useEffect(() => {
    // Touch input also fires compatibility mouse events at the tap point;
    // ignore those so a tap doesn't summon the pointer.
    let lastTouch = -Infinity;
    const fromTouch = () => performance.now() - lastTouch < 1000;
    const track = (e: MouseEvent) => {
      rawMouseX.set(e.clientX);
      rawMouseY.set(e.clientY);
      if (!fromTouch()) setVisible(true);
    };
    const show = () => { if (!fromTouch()) setVisible(true); };
    const hide = () => setVisible(false);
    const onPointerDown = (e: PointerEvent) => {
      if (e.pointerType === 'touch') { lastTouch = performance.now(); setVisible(false); }
    };
    const onMouseDown = (e: MouseEvent) => { if (e.button === 0 && !fromTouch()) setPressed(true); };
    const onMouseUp = () => setPressed(false);
    const media = window.matchMedia('(any-pointer: fine)');
    const onMedia = () => setHasFinePointer(media.matches);

    window.addEventListener('mouseover', track, true);
    window.addEventListener('mousemove', show, true);
    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('mousedown', onMouseDown, true);
    window.addEventListener('mouseup', onMouseUp, true);
    document.documentElement.addEventListener('mouseleave', hide);
    window.addEventListener('blur', hide);
    media.addEventListener('change', onMedia);
    return () => {
      window.removeEventListener('mouseover', track, true);
      window.removeEventListener('mousemove', show, true);
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('mousedown', onMouseDown, true);
      window.removeEventListener('mouseup', onMouseUp, true);
      document.documentElement.removeEventListener('mouseleave', hide);
      window.removeEventListener('blur', hide);
      media.removeEventListener('change', onMedia);
    };
  }, [rawMouseX, rawMouseY]);

  useEffect(() => {
    const springOptions = type === 'text' ? TEXT_SPRING_OPTIONS : POSITION_SPRING_OPTIONS;
    // Retarget the snapped position; animate() keeps the current velocity.
    const snapTo = (x: number, y: number) => {
      const prev = snapTarget.current;
      if (prev && prev.x === x && prev.y === y) return;
      snapTarget.current = { x, y };
      if (reduceMotion) {
        cursorX.jump(x);
        cursorY.jump(y);
        return;
      }
      animate(cursorX, x, { type: 'spring', ...springOptions });
      animate(cursorY, y, { type: 'spring', ...springOptions });
    };
    const setSize = (w: number, h: number) => {
      if (reduceMotion) {
        width.jump(w);
        height.jump(h);
      } else {
        width.set(w);
        height.set(h);
      }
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

        setSize(rect.width * scale, rect.height * scale);
      } else if (isHovered && type === 'text') {
        // I-BEAM (TEXT): snap to the insertion point and line a click would
        // land on, rather than the raw pointer position.
        const snap = element ? snapCaret(element, clientX, clientY) : null;
        if (snap) {
          snapTo(snap.x, snap.y);
          setSize(3, Math.max(snap.height, 14));
        } else {
          snapTo(clientX, clientY);
          setSize(3, 24);
        }
      } else if (isHovered && type === 'crosshair') {
        // CROSSHAIR (free mode: follows the pointer directly)
        setSize(32, 32);
      } else {
        // DEFAULT DOT (free mode: follows the pointer directly); shrinks while pressed
        const size = pressed ? 12 : 16;
        setSize(size, size);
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
  }, [isHovered, type, rect, getRect, cursorX, cursorY, width, height, magneticStrength, rawMouseX, rawMouseY, variant, isPressed, element, pressed, reduceMotion]);

  // Adjust positioning to be centered on the coordinate
  const translateX = useTransform([posX, width], ([x, w]: any[]) => x - w / 2);
  const translateY = useTransform([posY, height], ([y, h]: any[]) => y - h / 2);

  // Free-mode pointer (dot / crosshair) uses `difference` blending, so it is
  // light over dark content and dark over light content, like iPadOS. Only
  // once it is dot-sized: while morphing back out of a button it keeps the
  // button highlight's plain look.
  const adaptive = type === 'default' || type === 'crosshair';
  const blend = useTransform(width, (w) => (w <= 20 ? 'difference' : 'normal'));

  // The cursor and a button's highlight are one object: hand-offs between
  // them are instant (same frame, same shape). Only showing/hiding the
  // pointer itself (window enter/leave) fades.
  const lastVisible = useRef(visible);
  const visibilityChanged = lastVisible.current !== visible;
  useEffect(() => { lastVisible.current = visible; }, [visible]);

  // Determine base background color for smooth transitions
  const getBaseColor = () => {
    switch (type) {
      case 'button':
        return "rgba(255, 255, 255, 0.1)"; // = the button's highlight, so leaving starts from it
      case 'text':
        return "rgba(96, 165, 250, 1)";    // Text blue
      case 'crosshair':
        return "rgba(150, 150, 150, 0)";   // Transparent
      case 'default':
      default:
        return pressed ? "rgba(105, 105, 105, 1)" : "rgba(150, 150, 150, 1)"; // Default dot
    }
  };

  // Corner radius morphs with the shape instead of switching instantly.
  const radius = type === 'text' ? 1.5 : (isHovered && borderRadius ? borderRadius : 20);

  if (!hasFinePointer) return null;

  return (
    <motion.div
      ref={cursorRef}
      className="fixed pointer-events-none z-50 flex items-center justify-center overflow-hidden"
      style={{
        x: translateX,
        y: translateY,
        width,
        height,
        mixBlendMode: adaptive ? blend : 'normal',
      }}
      initial={{ opacity: 0, borderRadius: 20 }}
      animate={{
        // Over a button the cursor becomes the button's own highlight/lift.
        opacity: visible && type !== 'button' ? 1 : 0,
        backgroundColor: getBaseColor(),
        borderRadius: radius,
      }}
      transition={{
        duration: reduceMotion ? 0 : 0.15,
        opacity: { duration: visibilityChanged && !reduceMotion ? 0.15 : 0 },
        borderRadius: reduceMotion ? { duration: 0 } : { type: "spring", ...POSITION_SPRING_OPTIONS },
        backgroundColor: { duration: reduceMotion ? 0 : 0.2, ease: "easeInOut" },
      }}
    >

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
import type { Transition, Variants } from 'framer-motion';

/**
 * Presets físicos, rápidos e secos para o Grimório Tático (150ms–240ms).
 * Sem oscilações elásticas lentas; compatíveis com MotionConfig reducedMotion="user".
 */
export const MOTION_EASE: [number, number, number, number] = [0.22, 1, 0.36, 1];

export const FAST_TRANSITION: Transition = {
  duration: 0.16,
  ease: MOTION_EASE,
};

export const BASE_TRANSITION: Transition = {
  duration: 0.2,
  ease: MOTION_EASE,
};

export const INDICATOR_SPRING: Transition = {
  type: 'spring',
  stiffness: 520,
  damping: 38,
  mass: 0.7,
};

export const TAP_FEEDBACK = { scale: 0.94 };

export const TAB_CONTENT_VARIANTS: Variants = {
  initial: { opacity: 0, y: 6 },
  animate: {
    opacity: 1,
    y: 0,
    transition: { duration: 0.16, ease: MOTION_EASE },
  },
  exit: {
    opacity: 0,
    y: -4,
    transition: { duration: 0.12, ease: MOTION_EASE },
  },
};

export const MODAL_OVERLAY_VARIANTS: Variants = {
  initial: { opacity: 0 },
  animate: { opacity: 1, transition: { duration: 0.16 } },
  exit: { opacity: 0, transition: { duration: 0.14 } },
};

export const MODAL_PANEL_VARIANTS: Variants = {
  initial: { opacity: 0, y: 8, scale: 0.98 },
  animate: {
    opacity: 1,
    y: 0,
    scale: 1,
    transition: { duration: 0.18, ease: MOTION_EASE },
  },
  exit: {
    opacity: 0,
    y: 6,
    scale: 0.98,
    transition: { duration: 0.14, ease: MOTION_EASE },
  },
};

export const CONDITION_TAG_VARIANTS: Variants = {
  initial: { opacity: 0, scale: 0.9 },
  animate: {
    opacity: 1,
    scale: 1,
    transition: { duration: 0.14, ease: MOTION_EASE },
  },
  exit: {
    opacity: 0,
    scale: 0.9,
    transition: { duration: 0.12, ease: MOTION_EASE },
  },
};

export const DAMAGE_SHAKE_KEYFRAMES = {
  x: [-4, 4, -3, 3, 0],
  transition: { duration: 0.22, ease: 'easeInOut' as const },
};

/** Stagger curto (25ms) limitado aos primeiros 8 itens para nunca atrasar listas grandes. */
export function getStaggerDelay(index: number): number {
  return Math.min(index, 8) * 0.025;
}

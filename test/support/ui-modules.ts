// Tipos mínimos de los módulos JS puros de la UI (public/js), para importarlos en las pruebas.
import type { AgentEvent } from '../../src/agent/events.js';

// Un paso de la línea de tiempo: sus campos dependen del tipo (ver public/js/timeline.js).
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Step = Record<string, any>;
export type StepChange = { index: number; change: 'added' | 'updated' | 'state' } | null;

export interface TimelineModule {
  createTimeline(): { steps: Step[]; push(event: AgentEvent | Record<string, unknown>): StepChange };
  timelineFromEvents(events: AgentEvent[]): { steps: Step[] };
  phaseOf(step: Step | undefined): string | null;
  snapshotAt(steps: Step[], count: number): {
    phase: string;
    iteration: number;
    max_iterations: number | null;
    tokens_used: number | null;
    state: Step | null;
  };
  readingTime(step: Step | undefined): number;
}

export interface NarrationModule {
  CASE_LESSONS: Record<string, string>;
  STEP_LABELS: Record<string, string>;
  narrate(step: Step | undefined): string;
}

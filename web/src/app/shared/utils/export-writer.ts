import type { ExportOutput } from './export-output';

/** A sequential destination that provides backpressure for one chunk at a time. */
export type ExportWriter = Pick<ExportOutput, 'write'>;

import { Injectable, signal, inject } from '@angular/core';
import { UiStateService } from '../../../core/services/ui-state.service';

/**
 * Stores reader UI settings and persists them in ui state.
 */
@Injectable({ providedIn: 'root' })
export class SettingsStoreService {
  private readonly uiState = inject(UiStateService);

  /** Whether first page is shown as cover in dual mode. */
  readonly dualPageCover = signal<boolean>(
    this.load<boolean>('readerDualPageCover', true)
  );

  private load<T>(key: string, defaultValue: T): T {
    return this.uiState.getValue<T>(key) ?? defaultValue;
  }

  /** Debug mode for reader UI. */
  readonly debug = signal<boolean>(
    this.load<boolean>('readerDebug', false)
  );

  setDebug(val: boolean): void {
    this.debug.set(val);
    this.uiState.saveState({ readerDebug: val });
  }
}

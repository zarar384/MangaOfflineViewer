import { Component, ElementRef, EventEmitter, Input, OnChanges, Output, SimpleChanges, ViewChild, computed, input, signal } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';
import { TabsService } from '../../../core/services/tabs.service';
import {
  ExportService,
  LIBRARY_BACKUP_FILENAME,
  LibraryBackupExportProgress
} from '../../../core/services/export.service';
import { LoadingService } from '../../../core/services/loading.service';
import { UiStateService } from '../../../core/services/ui-state.service';
import { FILE_FORMAT_OPTIONS, FileFormat } from '../../../shared/enums/file-format';
import { MolvModule } from '../../../shared/components/molv-module.component';
import { WindowComponent } from '../../../shared/components/window/window.component';

export type BulkAction = 'delete' | 'save';
type BulkOperationResult = 'completed' | 'cancelled';
type SaveFilePickerOptions = {
  suggestedName: string;
  types: {
    description: string;
    accept: Record<string, string[]>;
  }[];
};
type SaveFilePickerWindow = Window & {
  showSaveFilePicker: (options: SaveFilePickerOptions) => Promise<FileSystemFileHandle>;
};

@Component({
  selector: 'bulk-action-window',
  imports: [MolvModule, TranslocoPipe, WindowComponent],
  templateUrl: './bulk-action-window.component.html',
  styleUrls: ['./bulk-action-window.component.css'],
  standalone: true
})
export class BulkActionWindowComponent implements OnChanges {
  @Input() isVisible = false;
  @Input() returnFocusTo: HTMLElement | null = null;
  @ViewChild('progressView')
  set progressView(element: ElementRef<HTMLElement> | undefined) {
    this.progressElement = element;
    // The existing trap keeps this focus inside the modal; the setter runs
    // only when the progress view is created or removed.
    element?.nativeElement.focus();
  }
  private progressElement?: ElementRef<HTMLElement>;

  readonly action = input<BulkAction | null>(null);
  readonly selectedIds = input<ReadonlySet<number> | null>(null);

  @Output() closeWindow = new EventEmitter<void>();
  @Output() operationFinished = new EventEmitter<BulkAction>();

  readonly backupFormat = signal<FileFormat>(FileFormat.MHTML);
  readonly fileFormatOptions = FILE_FORMAT_OPTIONS;
  readonly bulkError = signal<string | null>(null);
  readonly isBulkOperationActive = signal(false);
  readonly exportProgress = signal<LibraryBackupExportProgress | null>(null);
  private exportWork?: AbortController;

  // Cache selection-wide scans until the snapshot or library IDs change.
  readonly bulkBlurredCount = computed(() => {
    const blurredIds = this.tabsService.blurredTabIdsState();
    let count = 0;
    for (const id of this.selectedIds() ?? []) {
      if (blurredIds.has(id)) count++;
    }
    return count;
  });
  readonly deletesEntireLibrary = computed(() => {
    const allIds = this.tabsService.allTabIdsState();
    const selectedIds = this.selectedIds();
    return this.action() === 'delete' &&
      selectedIds !== null &&
      selectedIds.size > 0 &&
      selectedIds.size === allIds.size &&
      [...selectedIds].every(id => allIds.has(id));
  });

  constructor(
    private tabsService: TabsService,
    private exportService: ExportService,
    private loading: LoadingService,
    private uiState: UiStateService
  ) { }

  ngOnChanges(changes: SimpleChanges): void {
    if (this.isVisible && changes['isVisible']) {
      if (this.action() === 'save') {
        this.backupFormat.set(this.uiState.getValue<FileFormat>('downloadMod') ?? FileFormat.MHTML);
      }
      this.bulkError.set(null);
    }
  }

  onWindowClose(): void {
    if (this.isBulkOperationActive()) return;
    this.bulkError.set(null);
    this.closeWindow.emit();
  }

  async confirmDelete(): Promise<void> {
    await this.runBulkOperation('delete', 'errors.deleteFailed', async ids => {
      await this.tabsService.deleteTabs(ids);
      return 'completed';
    });
  }

  async confirmSaveZip(): Promise<void> {
    const format = this.backupFormat();
    this.exportProgress.set(null);
    await this.runBulkOperation('save', 'errors.exportFailed', async ids => {
      const work = new AbortController();
      this.exportWork = work;
      const pickerWindow = window as Partial<SaveFilePickerWindow>;
      let handle: FileSystemFileHandle | undefined;
      try {
        if (typeof pickerWindow.showSaveFilePicker === 'function') {
          try {
            // Invoke the picker from the click's synchronous path to preserve user activation.
            handle = await pickerWindow.showSaveFilePicker({
              suggestedName: LIBRARY_BACKUP_FILENAME,
              types: [{
                description: 'ZIP archive',
                accept: { 'application/zip': ['.zip'] }
              }]
            });
          } catch (error) {
            if (error instanceof DOMException && error.name === 'AbortError') return 'cancelled';
            throw error;
          }
        }

        await this.exportService.exportLibraryBackup(
          ids,
          format,
          handle,
          progress => {
            // Move focus before finalization removes the only focusable control.
            if (progress.finalizing &&
                document.activeElement instanceof HTMLElement &&
                document.activeElement.classList.contains('bulk-export-cancel')) {
              this.progressElement?.nativeElement.focus();
            }
            this.exportProgress.set(progress);
          },
          work.signal
        );
        return 'completed';
      } catch (error) {
        // Only the exact controller reason is user cancellation; filesystem
        // AbortError instances remain real export failures.
        if (work.signal.aborted && error === work.signal.reason) return 'cancelled';
        throw error;
      } finally {
        if (this.exportWork === work) this.exportWork = undefined;
      }
    });
  }

  get exportCancellationRequested(): boolean {
    return this.exportWork?.signal.aborted === true;
  }

  cancelExport(): void {
    // Finalization closes the destination and is no longer cancellable.
    if (this.exportProgress()?.finalizing) return;
    // Keep focus inside the dialog before disabling the cancel button.
    this.progressElement?.nativeElement.focus();
    this.exportWork?.abort();
  }

  private async runBulkOperation(
    action: BulkAction,
    errorKey: string,
    operation: (ids: ReadonlySet<number>) => Promise<BulkOperationResult>
  ): Promise<void> {
    const selectedIds = this.selectedIds();
    if (this.action() !== action || this.isBulkOperationActive() || !selectedIds?.size) return;

    // Set the guard before the first await so rapid confirmation cannot start
    // a second operation for the same snapshot.
    this.isBulkOperationActive.set(true);
    this.bulkError.set(null);
    // The local export progress keeps the global loader from covering the active dialog.
    if (action === 'delete') this.loading.show();
    let succeeded = false;

    try {
      const result = await operation(selectedIds);
      if (result === 'completed') {
        this.operationFinished.emit(action);
        succeeded = true;
      }
    } catch (error) {
      console.error(`Failed to ${action} selected manga`, error);
      this.bulkError.set(errorKey);
    } finally {
      this.isBulkOperationActive.set(false);
      if (action === 'delete') this.loading.hide();
      if (action === 'save') this.exportProgress.set(null);
      if (succeeded) this.onWindowClose();
    }
  }
}

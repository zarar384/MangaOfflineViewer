import { Component, EventEmitter, Input, OnChanges, Output, SimpleChanges, computed, input, signal } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';
import { TabsService } from '../../../core/services/tabs.service';
import { ExportService, LIBRARY_BACKUP_FILENAME } from '../../../core/services/export.service';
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

  readonly action = input<BulkAction | null>(null);
  readonly selectedIds = input<ReadonlySet<number> | null>(null);

  @Output() closeWindow = new EventEmitter<void>();
  @Output() operationFinished = new EventEmitter<BulkAction>();

  readonly backupFormat = signal<FileFormat>(FileFormat.MHTML);
  readonly fileFormatOptions = FILE_FORMAT_OPTIONS;
  readonly bulkError = signal<string | null>(null);
  readonly isBulkOperationActive = signal(false);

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
    await this.runBulkOperation('save', 'errors.exportFailed', async ids => {
      const pickerWindow = window as Partial<SaveFilePickerWindow>;
      let handle: FileSystemFileHandle | undefined;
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

      await this.exportService.exportLibraryBackup(ids, format, handle);
      return 'completed';
    });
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
    this.loading.show();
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
      this.loading.hide();
      if (succeeded) this.onWindowClose();
    }
  }
}
